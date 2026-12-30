import {Injectable, computed, effect, inject, signal} from '@angular/core';
import {takeUntilDestroyed, toSignal} from '@angular/core/rxjs-interop';
import {FormControl, FormGroup} from '@angular/forms';
import {TranslateService} from '@ngx-translate/core';
import {ObNotificationService} from '@oblique/oblique';
import {Subject, filter} from 'rxjs';
import {v4 as uuidv4} from 'uuid';
import {IQuestion, Language} from '../shared/model/answer';
import {Attachment, ChatHistoryMessage, ChatTitle, ConversationGeneration} from '../shared/model/chat-history';
import {ChatMessage, ChatMessageSource} from '../shared/model/chat-message';
import {Feedback} from '../shared/model/feedback';
import {FormDef} from '../shared/model/form-definition';
import {TRANSLATION_TASK} from '../shared/model/task';
import {ToolApprovalRequest} from '../shared/model/tool-step';
import {DOSSIER_FEATURE, UserStatus} from '../shared/model/user';
import {AuthenticationServiceV2} from '../shared/services/auth.service';
import {ConversationService} from '../shared/services/conversation.service';
import {DynamicFormService} from '../shared/services/dynamic-form.service';
import {FeedbackService} from '../shared/services/feedback.service';
import {TaskService} from '../shared/services/task.service';
import {ChatAttachmentsStore} from './chat-attachments.store';
import {ChatConversationsStore} from './chat-conversations.store';
import {ChatGenerationStore, StreamingCallbacks, StreamingTarget} from './chat-generation.store';
import {ChatScrollRequest, ChatTurn, StreamOptions} from './chat.models';
import {QuestionHistory} from './question-history';
import {HistoryDirection} from '../shared/components/autocomplete-input/autocomplete-input.component';
import {AutocompleteType, ChatAutocompleteService, ChatConversationManagerService, ChatSuggestionService, LANGUAGE_MAP} from './services';

/**
 * État du chat (signals) et orchestration : saisie, envoi, régénération, Stop, conversations, pièces jointes.
 * Fourni par `ChatComponent` : l'état est réinitialisé à chaque ouverture de la page et les générations en cours
 * sont annulées à sa destruction ; seul le cache des messages (`ChatConversationManagerService`) est conservé.
 */
@Injectable()
export class ChatStore {
	readonly searchCtrl = new FormControl();
	readonly conversationTitles = computed(() => this.conversations.titles());
	readonly currentConversation = computed(() => this.conversations.current());
	readonly messages = computed(() => this.manager.messages(this.currentConversation()?.conversationId ?? null)());
	readonly isRegistered = computed(() => this.user()?.status === UserStatus.ACTIVE);
	/** Dossiers des assurés offerts (F9g) : sinon, aucun point d'entrée et les conversations s'ouvrent en mode classique. */
	readonly canUseDossiers = computed(() => this.isRegistered() && !!this.user()?.features?.includes(DOSSIER_FEATURE));
	readonly commandMode = computed(() => this.isCommandMode());
	readonly activeForm = computed(() => this.form());
	readonly suggestions = computed(() => this.suggestionService.suggestions());
	readonly optionService = computed(() => this.autocompleteService.getOptionService(this.isCommandMode(), !!this.currentConversation()));
	readonly isGenerating = computed(() => this.generation.isGenerating());
	readonly isStopping = computed(() => this.generation.isStopping());
	/** Pièces jointes du composer (pas encore envoyées). */
	readonly attachments = computed(() => this.attachmentsStore.pending());
	readonly attachmentsPollingTimedOut = computed(() => this.attachmentsStore.pollingTimedOut());
	readonly isUploading = computed(() => this.attachmentsStore.isUploading());
	readonly canSend = computed(() => !!this.searchValue() && !this.attachmentsStore.isUploading());
	/** Dernier échange question/réponse, s'il peut être régénéré ou modifié. */
	readonly replayableTurn = computed<ChatTurn | null>(() => {
		const [question, answer] = this.messages().slice(-2);
		const isTurn = question?.source === ChatMessageSource.USER && answer?.source === ChatMessageSource.LLM;
		return isTurn && answer.isCompleted && !this.isGenerating() ? {question, answer} : null;
	});
	readonly scrollRequests = new Subject<ChatScrollRequest>();
	/** Demandes de focus sur la saisie (nouvelle conversation, conversation ouverte, exemple choisi). */
	readonly focusRequests = new Subject<void>();
	/** Demandes de modification de la dernière question (raccourci clavier, F32). */
	readonly editRequests = new Subject<void>();
	readonly userFirstName = computed(() => this.user()?.firstName?.trim() || null);
	private readonly isCommandMode = signal(false);
	private readonly history = new QuestionHistory();
	private readonly form = signal<{def: FormDef; group: FormGroup} | undefined>(undefined);
	private readonly searchValue = toSignal(this.searchCtrl.valueChanges, {initialValue: this.searchCtrl.value});
	private readonly authService = inject(AuthenticationServiceV2);
	private readonly user = toSignal(this.authService.$authenticatedUser);
	private readonly conversations = inject(ChatConversationsStore);
	private readonly generation = inject(ChatGenerationStore);
	private readonly attachmentsStore = inject(ChatAttachmentsStore);
	private readonly manager = inject(ChatConversationManagerService);
	private readonly suggestionService = inject(ChatSuggestionService);
	private readonly autocompleteService = inject(ChatAutocompleteService);
	private readonly conversationService = inject(ConversationService);
	private readonly feedbackService = inject(FeedbackService);
	private readonly dfs = inject(DynamicFormService);
	private readonly translateService = inject(TranslateService);
	private readonly notif = inject(ObNotificationService);

	constructor() {
		// La saisie est bloquée pendant la génération d'une réponse.
		effect(() => (this.isGenerating() ? this.searchCtrl.disable() : this.searchCtrl.enable()));
		this.authService.$authenticatedUser.pipe(takeUntilDestroyed()).subscribe(user => {
			if (user?.status === UserStatus.ACTIVE) this.conversations.loadTitles();
		});
		// Traduction terminée (F7) : le fichier traduit rejoint les pièces jointes de sa conversation, si elle est affichée.
		inject(TaskService)
			.completions()
			.pipe(
				filter(task => task.type === TRANSLATION_TASK && task.status === 'SUCCEEDED'),
				takeUntilDestroyed()
			)
			.subscribe(task => this.attachmentsStore.sync(task.conversationId));
	}

	setCommandMode(input: string | undefined): void {
		this.isCommandMode.set(!!input?.startsWith('/'));
	}

	optionLabel(option: AutocompleteType): string {
		return this.autocompleteService.getOptionLabel(option, this.isCommandMode());
	}

	selectOption(value: AutocompleteType): void {
		if (this.autocompleteService.isCommand(value)) {
			this.searchCtrl.setValue(value.name);
		} else {
			this.selectFaqOption(value);
		}
	}

	clearSearch(): void {
		this.searchCtrl.setValue('');
	}

	/** Place `text` en tête de la question (« Demander à ZIA » sur un passage) et rend le focus à la saisie. */
	prefill(text: string): void {
		this.closeForm();
		const current: unknown = this.searchCtrl.value;
		this.searchCtrl.setValue(typeof current === 'string' && current.trim() ? `${text}${current}` : text);
		this.focusRequests.next();
	}

	send(): void {
		if (!this.canSend()) return;
		this.ask(this.searchCtrl.value);
		this.clearSearch();
	}

	/** ↑ / ↓ dans la saisie : rappelle les questions de la conversation (F32) ; `false` si rien ne change. */
	recallQuestion(direction: HistoryDirection, atEdge = true): boolean {
		const questions = this.messages()
			.filter(message => message.source === ChatMessageSource.USER && !!message.message)
			.map(message => message.message)
			.reverse();
		const current: unknown = this.searchCtrl.value;
		const text = this.history.navigate(direction, questions, typeof current === 'string' ? current : '', atEdge);
		if (text === null) return false;
		this.searchCtrl.setValue(text);
		return true;
	}

	newChat(): void {
		this.history.reset();
		this.generation.cancelPending();
		this.conversations.startNew();
		this.attachmentsStore.reset();
		this.manager.initNewChat();
		this.suggestionService.clearSpecificSuggestions();
		this.scrollRequests.next('reset');
		this.focusRequests.next();
	}

	selectConversation(chatTitle: ChatTitle): void {
		this.history.reset();
		this.conversations.markSelected(chatTitle.conversationId);
		this.generation.cancelPending();
		this.attachmentsStore.suspend();
		this.conversationService.getConversation(chatTitle.conversationId).subscribe(conversation => {
			this.conversations.open(chatTitle);
			const generation = conversation.generation;
			const messages = this.withoutReplacedTurn(conversation.messages, generation?.replaceMessageId).map(message =>
				this.manager.historyMessageToChatMessage(message)
			);
			this.attachmentsStore.load(chatTitle.conversationId, conversation.attachments);
			this.manager.setConversationMessages(chatTitle.conversationId, messages);
			this.suggestionService.setSpecificSuggestionsFromMessages(messages);
			if (generation) this.followGeneration(chatTitle.conversationId, generation);
			this.scrollRequests.next('opened');
			this.focusRequests.next();
		});
	}

	/** Conversation supprimée côté backend (depuis l'historique). */
	deleteConversation(conversation: ChatTitle): void {
		this.generation.cancelConversation(conversation.conversationId);
		if (this.conversations.remove(conversation.conversationId)) {
			this.history.reset();
			this.manager.initNewChat();
			this.suggestionService.clearSpecificSuggestions();
			this.scrollRequests.next('reset');
		}
		this.manager.deleteConversation(conversation.conversationId);
	}

	renameConversation(event: {conversationId: string; title: string}): void {
		this.conversations.rename(event.conversationId, event.title);
	}

	stopGeneration(): void {
		this.generation.stop();
	}

	decideToolApproval(answer: ChatMessage, {stepId, decision, arguments: args}: ToolApprovalRequest): void {
		this.generation.decideToolApproval(this.currentConversation()?.conversationId, answer.clientId, stepId, decision, args);
	}

	isReplayable(message: ChatMessage): boolean {
		const turn = this.replayableTurn();
		return !!turn && (message.clientId === turn.question.clientId || message.clientId === turn.answer.clientId);
	}

	regenerateLastAnswer(): void {
		const turn = this.replayableTurn();
		if (turn) this.replayTurn(turn, turn.question.message);
	}

	editLastQuestion(text: string): void {
		const turn = this.replayableTurn();
		if (turn && text?.trim()) this.replayTurn(turn, text.trim());
	}

	/**
	 * Renvoie une question déjà posée en imposant le workspace choisi par l'utilisateur (badge sous la question) :
	 * ajoute une nouvelle paire question/réponse, sans toucher à l'historique existant.
	 */
	changeWorkspace(event: {question: string; workspace: string}): void {
		if (event?.question && event.workspace) this.ask(event.question, event.workspace);
	}

	sendFeedback(feedback: Feedback): void {
		const conversationId = this.currentConversation().conversationId;
		this.feedbackService.sendAnswerFeedback({conversationId, ...feedback}).subscribe(() => this.notif.success('feedback.success'));
	}

	handleSuggestionAction(action: string): void {
		const result = this.suggestionService.handleSuggestionAction(action, this.messages());
		if (result.shouldShowForm) {
			this.form.set({def: result.formDef, group: result.formGroup});
		} else if (result.searchValue) {
			this.searchCtrl.setValue(result.searchValue);
		}
	}

	submitForm(): void {
		const {def, group} = this.form();
		this.form.set(undefined);
		this.searchCtrl.setValue(this.dfs.hydrate(def, group.getRawValue()));
		this.send();
	}

	closeForm(): void {
		this.form.set(undefined);
	}

	addAttachments(files: File[]): void {
		this.attachmentsStore.upload(files, this.currentConversation(), conversationId =>
			this.conversations.ensureCurrent('Processing attachments...', conversationId)
		);
	}

	retryAttachment(attachment: Attachment): void {
		this.attachmentsStore.retry(attachment, this.currentConversation());
	}

	removeAttachment(id: number): void {
		this.attachmentsStore.remove(id);
	}

	cancelAttachment(attachment: Attachment): void {
		this.attachmentsStore.cancel(attachment);
	}

	downloadAttachment(attachment: Attachment): void {
		this.attachmentsStore.download(attachment, this.currentConversation()?.conversationId);
	}

	refreshAttachmentsStatus(): void {
		this.attachmentsStore.refresh(this.currentConversation()?.conversationId);
	}

	private selectFaqOption(question: IQuestion): void {
		const conversationId = this.currentConversation()?.conversationId;
		const sourceType = question.url?.startsWith('http') ? 'URL' : 'FILE';
		const sources = question.url ? [{type: sourceType, link: question.url}] : undefined;
		this.manager.addMessage(conversationId, ChatMessageSource.USER, question.text, false, true, question.language, question.id);
		this.manager.addMessage(conversationId, ChatMessageSource.FAQ, question.answer.text, false, true, question.language, question.id, question.url, sources);
		this.clearSearch();
		this.scrollRequests.next('last-user');
		this.saveFaqExchange();
	}

	private saveFaqExchange(): void {
		if (!this.isRegistered()) return;
		const current = this.currentConversation();
		const messages = this.messages();
		if (current) {
			this.conversationService.update(current.conversationId, [messages.at(-2), messages.at(-1)]);
		} else {
			this.conversationService.init(messages).subscribe(() => this.conversations.refresh(true));
		}
	}

	private ask(text: string, workspace?: string): void {
		if (this.attachmentsStore.isUploading()) return;
		this.history.reset();
		const conversationId = this.conversations.ensureCurrent(text);
		this.conversations.listProvisional(text);
		const question = this.manager.addMessage(conversationId, ChatMessageSource.USER, text);
		const answer = this.manager.addMessage(conversationId, ChatMessageSource.LLM, '', false, false);
		this.attachmentsStore.markSent();
		this.suggestionService.clearSpecificSuggestions();
		this.stream({conversationId, questionId: question.clientId, answerId: answer.clientId}, text, {workspace});
		this.scrollRequests.next('last-user');
	}

	/**
	 * Rejoue le dernier échange en remplaçant la réponse enregistrée (`id`, sinon `replaceableId`). La réponse est
	 * remplacée par un nouveau message : un flux précédent encore ouvert (génération du titre) ne peut ainsi pas
	 * modifier la nouvelle réponse. Si le backend refuse (409), le tour est rétabli.
	 */
	private replayTurn({question, answer}: ChatTurn, text: string): void {
		if (this.attachmentsStore.isUploading()) return;
		const conversationId = this.currentConversation()?.conversationId;
		if (!conversationId) return;
		const replaceMessageId = answer.id ?? answer.replaceableId;
		const next: ChatMessage = {
			clientId: uuidv4(),
			message: '',
			source: ChatMessageSource.LLM,
			timestamp: new Date(),
			isCompleted: false,
			sources: [],
			replaceableId: replaceMessageId
		};
		this.manager.replaceMessage(conversationId, answer.clientId, next);
		this.manager.patchMessage(conversationId, question.clientId, {message: text, workspace: undefined});
		const sentAttachments = this.attachmentsStore.markSent();
		const restore = () => {
			this.manager.replaceMessage(conversationId, next.clientId, answer);
			this.manager.patchMessage(conversationId, question.clientId, {message: question.message, workspace: question.workspace});
			this.attachmentsStore.restorePending(sentAttachments);
		};
		this.suggestionService.clearSpecificSuggestions();
		this.stream({conversationId, questionId: question.clientId, answerId: next.clientId}, text, {replaceMessageId, restore});
		this.scrollRequests.next('last-user');
	}

	private stream(target: StreamingTarget, query: string, {workspace, replaceMessageId, restore}: StreamOptions): void {
		const request = {
			query,
			conversationId: target.conversationId,
			language: LANGUAGE_MAP[this.translateService.getCurrentLang()] || Language.DE,
			workspace,
			replaceMessageId
		};
		this.generation.start(target, request, {restore, ...this.streamingCallbacks(target)});
	}

	private streamingCallbacks(target: StreamingTarget): StreamingCallbacks {
		return {
			closed: () => this.conversations.refreshIfProvisional(target.conversationId),
			updated: () => this.scrollRequests.next('visibility')
		};
	}

	/** Échange remplacé par la génération en cours (régénération) : il est retiré de l'historique affiché. */
	private withoutReplacedTurn(messages: ChatHistoryMessage[], replaceMessageId?: string | null): ChatHistoryMessage[] {
		const index = replaceMessageId ? messages.findIndex(message => message.messageId === replaceMessageId) : -1;
		if (index < 0) return messages;
		const start = messages[index - 1]?.role.toUpperCase() === 'USER' ? index - 1 : index;
		return [...messages.slice(0, start), ...messages.slice(index + 1)];
	}

	/** Génération toujours en cours côté backend (T6) : son flux est rejoué dans une nouvelle paire question/réponse. */
	private followGeneration(conversationId: string, {messageId, query, replaceMessageId}: ConversationGeneration): void {
		const question = this.manager.addMessage(conversationId, ChatMessageSource.USER, query);
		const answer = this.manager.addMessage(conversationId, ChatMessageSource.LLM, '', false, false);
		// Comme replayTurn : en cas d'échec, « Régénérer » remplace encore l'échange enregistré, masqué ici.
		this.manager.patchMessage(conversationId, answer.clientId, {generationId: messageId, replaceableId: replaceMessageId ?? undefined});
		this.suggestionService.clearSpecificSuggestions();
		const target = {conversationId, questionId: question.clientId, answerId: answer.clientId};
		this.generation.resume(target, messageId, this.streamingCallbacks(target));
	}
}
