import {
	ChangeDetectionStrategy,
	ChangeDetectorRef,
	Component,
	DestroyRef,
	ElementRef,
	EventEmitter,
	HostListener,
	Input,
	OnChanges,
	Output,
	SimpleChanges,
	ViewChild,
	inject,
	signal
} from '@angular/core';
import {ObNotificationService} from '@oblique/oblique';
import {ChatMessage, ChatMessageSource} from '../../model/chat-message';
import {FEEDBACK_TEXT_MAX_LENGTH, Feedback, FeedbackPassage} from '../../model/feedback';
import {MarkdownComponent} from 'ngx-markdown';
import {WorkspaceBadgeComponent} from '../workspace-badge/workspace-badge.component';
import {MatTooltip} from '@angular/material/tooltip';
import {MatIcon} from '@angular/material/icon';
import {FormsModule} from '@angular/forms';
import {forkJoin} from 'rxjs';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {CdkTextareaAutosize} from '@angular/cdk/text-field';
import {MatExpansionPanel, MatExpansionPanelHeader, MatExpansionPanelTitle} from '@angular/material/expansion';
import {SourceListComponent} from '../source-list/source-list.component';
import {MessageActionComponent} from '../message-action/message-action.component';
import {TranslatePipe} from '@ngx-translate/core';
import {ToolApprovalRequest} from '../../model/tool-step';
import {ToolStepsComponent} from '../tool-steps/tool-steps.component';
import {CitationsDirective} from '../citations/citations.directive';
import {SourceViewerStore} from '../source-viewer/source-viewer.store';
import {sortSourcesByCitation} from '../../utils/citations';
import {TranslationErrorType} from '../../model/translation-feedback';
import {FeedbackService} from '../../services/feedback.service';
import {sentenceContext} from '../../utils/sentence-context';
import {TranslationRange, findPassage, findTranslations, rangeFromOffsets, textOffset} from '../../utils/translation-range';
import {TranslationCorrection, TranslationCorrectionComponent} from '../translation-correction/translation-correction.component';

const MIN_EDIT_WIDTH_PX = 240;
/** Largeur de la fenêtre de correction (`translation-correction.component.scss`). */
const CORRECTION_BOX_WIDTH_PX = 320;
/** Durée d'un message du bandeau (« Seule la traduction peut être notée »…). */
const NOTICE_MS = 3000;
/** Surlignages (CSS Custom Highlight API, styles globaux) : traduction corrigeable, passages corrigés. */
const SCOPE_HIGHLIGHT = 'zco-translation-scope';
const SENT_HIGHLIGHT = 'zco-translation-sent';

/** Passage refusé, signalé un instant par le bandeau : hors de la traduction, trop long, introuvable (saisi). */
type PassageNotice = 'outside' | 'too-long' | 'not-found';

const NOTICE_KEYS: Record<PassageNotice, string> = {
	outside: 'translation-feedback.outside',
	'too-long': 'feedback.passage.too-long',
	'not-found': 'feedback.passage.not-found'
};

/** Phrase du passage et, sur une traduction, rang de celle-ci. */
type PassageContext = Omit<FeedbackPassage, 'segment'>;

/** Passage surligné dans une traduction, en attente de sa correction. */
interface CorrectionTarget {
	segment: string;
	range: Range;
	context: PassageContext;
	/** Position de la fenêtre de correction dans la réponse (px). */
	top: number;
	left: number;
}

/** Correction envoyée, listée sous la réponse. */
interface SentCorrection {
	segment: string;
	correction?: string;
	errorType: TranslationErrorType;
}

@Component({
	selector: 'zco-chat-message',
	templateUrl: './chat-message.component.html',
	styleUrl: './chat-message.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [
		MarkdownComponent,
		WorkspaceBadgeComponent,
		MatTooltip,
		MatIcon,
		FormsModule,
		CdkTextareaAutosize,
		MatExpansionPanel,
		MatExpansionPanelHeader,
		MatExpansionPanelTitle,
		SourceListComponent,
		MessageActionComponent,
		ToolStepsComponent,
		CitationsDirective,
		TranslationCorrectionComponent,
		TranslatePipe
	]
})
export class ChatMessageComponent implements OnChanges {
	@Input() previousMessage: ChatMessage;
	@Input() message: ChatMessage;
	@Input() conversationId: string;
	/** Message appartenant au dernier échange, qui peut être régénéré (réponse) ou modifié (question). */
	@Input() replayable = false;
	@Output() readonly feedback: EventEmitter<Feedback> = new EventEmitter<Feedback>();
	@Output() readonly workspaceChange = new EventEmitter<{question: string; workspace: string}>();
	@Output() readonly regenerate = new EventEmitter<void>();
	@Output() readonly editQuestion = new EventEmitter<string>();
	/** Arrêt de la génération en cours, demandé depuis la réponse. */
	@Output() readonly stop = new EventEmitter<void>();
	/** Décision sur une demande d'approbation d'outil de la réponse. */
	@Output() readonly toolApproval = new EventEmitter<ToolApprovalRequest>();
	@ViewChild('editInput') editInput?: ElementRef<HTMLTextAreaElement>;
	@ViewChild('answer', {read: ElementRef}) answer?: ElementRef<HTMLElement>;
	@ViewChild('answerBody') answerBody?: ElementRef<HTMLElement>;
	@ViewChild(MessageActionComponent) actions?: MessageActionComponent;
	/** Saisie du passage au clavier, à la place du surlignage. */
	@ViewChild('passageInput') passageInput?: ElementRef<HTMLInputElement>;
	sourcePanelOpen: boolean;
	/** Source mise en évidence dans la liste après un clic sur sa pastille de citation. */
	highlightedCitation?: number;
	editing = false;
	editedQuestion = '';
	/** Largeur de la bulle figée pendant l'édition (px). */
	editWidth?: number;
	/** Une traduction de zia-translation est retrouvée dans la réponse affichée : elle peut être notée. */
	readonly correctable = signal(false);
	/** Mode correction : la traduction est encadrée, un passage surligné ouvre la fenêtre de correction. */
	readonly correcting = signal(false);
	readonly correctionTarget = signal<CorrectionTarget | null>(null);
	readonly sendingCorrection = signal(false);
	readonly sentCorrections = signal<SentCorrection[]>([]);
	/** Choix d'un passage pour la fenêtre de feedback (fermée le temps de surligner). */
	readonly pickingPassage = signal(false);
	/** Passage refusé : le bandeau le signale un instant. */
	readonly notice = signal<PassageNotice | null>(null);
	/** Passage saisi au clavier. */
	typedPassage = '';
	readonly maxPassageLength = FEEDBACK_TEXT_MAX_LENGTH;
	protected readonly ChatMessageSource = ChatMessageSource;
	private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
	private readonly viewer = inject(SourceViewerStore, {optional: true});
	/** Citation dont la carte doit recevoir le focus (clic sur une pastille, sans panneau des sources). */
	private pendingFocusCitation?: number;
	private readonly feedbackService = inject(FeedbackService);
	private readonly notif = inject(ObNotificationService);
	/** Traductions retrouvées dans le texte affiché (positions dans `textContent`). */
	private translationRanges: TranslationRange[] = [];
	/** Plages ajoutées aux surlignages globaux par cette réponse, retirées à sa destruction. */
	private highlighted: {name: string; range: Range}[] = [];
	private noticeTimer?: ReturnType<typeof setTimeout>;
	private readonly destroyRef = inject(DestroyRef);
	private readonly cdr = inject(ChangeDetectorRef);

	constructor() {
		this.destroyRef.onDestroy(() => {
			this.removeHighlights();
			clearTimeout(this.noticeTimer);
		});
	}

	ngOnChanges(changes: SimpleChanges): void {
		// Autre message : la correction en cours ne vaut plus.
		if (changes['message'] && changes['message'].previousValue?.clientId !== this.message?.clientId) this.stopCorrection();
		// Message remplacé (streaming) : le panneau ouvert sur cette réponse reprend ses nouvelles sources.
		if (changes['message'] && this.message) this.viewer?.syncSources(this.message.clientId, sortSourcesByCitation(this.message.sources ?? []));
	}

	/** Réponse en cours de génération. */
	get isGenerating(): boolean {
		return this.message.source !== ChatMessageSource.USER && !this.message.isCompleted;
	}

	/** Statut d'avancement animé : seulement pendant la génération (une erreur finale garde son statut, figée). */
	get showsProgressStatus(): boolean {
		return this.isGenerating && !!this.message.status;
	}

	/** Consigne du bandeau, remplacée un instant par le message d'un passage refusé. */
	get bannerKey(): string {
		const notice = this.notice();
		if (notice) return NOTICE_KEYS[notice];
		if (this.correcting()) return 'translation-feedback.banner';
		return this.correctable() ? 'translation-feedback.passage.banner' : 'feedback.passage.banner';
	}

	/** Barre d'actions (feedback, copier, régénérer) : réponse terminée et enregistrée. */
	get showActions(): boolean {
		return !!this.message.isCompleted && !this.message.inError && !(this.message.interrupted && !this.message.id);
	}

	/**
	 * Feedback de la fenêtre 👍/👎 : sur la réponse (remonté au chat), ou sur la traduction qui contient le passage ;
	 * sans passage, sur chaque traduction affichée.
	 */
	sendFeedback(event: Feedback) {
		if (!this.correctable()) {
			this.feedback.emit(event);
			return;
		}
		const {messageId, isPositive, comment, segment, segmentOffset, sentence} = event;
		const indexes = event.translationIndex === undefined ? this.translationRanges.map(r => r.translationIndex) : [event.translationIndex];
		forkJoin(
			indexes.map(translationIndex =>
				this.feedbackService.sendTranslationFeedback({
					conversationId: this.conversationId,
					messageId,
					translationIndex,
					isPositive,
					comment,
					segment,
					segmentOffset,
					sentence
				})
			)
		).subscribe({next: () => this.notif.success('feedback.success'), error: () => this.notif.error('feedback.error')});
	}

	/** « Sélectionner un passage » : la prochaine sélection dans la réponse (dans la traduction, s'il y en a une) le donne. */
	startPassagePick(): void {
		this.stopCorrection();
		this.pickingPassage.set(true);
		if (this.correctable()) this.highlightTranslations();
		this.focusPassageInput();
	}

	/** Échap pendant le choix d'un passage : la fenêtre de feedback rouvre sans passage. */
	@HostListener('document:keydown.escape')
	onEscape(): void {
		if (this.pickingPassage()) this.endPassagePick(null);
	}

	/** Réponse rendue : cherche les traductions de zia-translation dans le texte affiché. */
	answerRendered(): void {
		const container = this.answer?.nativeElement;
		this.translationRanges = container && this.message.translations?.length ? findTranslations(container.textContent ?? '', this.message.translations) : [];
		this.correctable.set(this.translationRanges.length > 0);
		if (this.correcting()) this.highlightTranslations();
	}

	/** 👎 sur une traduction : entrée ou sortie du mode correction. */
	toggleCorrection(): void {
		if (this.correcting()) {
			this.stopCorrection();
			return;
		}
		this.pickingPassage.set(false);
		this.correcting.set(true);
		this.highlightTranslations();
		this.focusPassageInput();
	}

	/** Fenêtre de correction fermée : le focus revient à la saisie du passage. */
	closeCorrection(): void {
		this.correctionTarget.set(null);
		this.focusPassageInput();
	}

	/** Sélection terminée à la souris. */
	@HostListener('document:mouseup')
	onMouseUp(): void {
		this.takeSelection();
	}

	/** Sélection terminée au clavier (Maj + flèches, navigation au curseur) : au relâchement de Maj, pour ne pas l'interrompre. */
	@HostListener('document:keyup.shift')
	onShiftUp(): void {
		this.takeSelection();
	}

	/**
	 * Passage saisi au clavier : cherché dans la traduction (sur une traduction) ou dans la réponse, aux espacements
	 * près, puis choisi comme s'il était surligné.
	 */
	chooseTypedPassage(): void {
		const container = this.answer?.nativeElement;
		if (!container || !this.typedPassage.trim()) return;
		const text = container.textContent ?? '';
		const scopes = this.correctable() ? this.translationRanges : [{start: 0, end: text.length}];
		const found = scopes.map(scope => findPassage(text, this.typedPassage, scope.start, scope.end)).find(Boolean);
		const range = found && rangeFromOffsets(container, found.start, found.end);
		if (!range) {
			this.showNotice('not-found');
			return;
		}
		this.typedPassage = '';
		this.choosePassage(range, found.start);
	}

	sendCorrection(correction: TranslationCorrection): void {
		const target = this.correctionTarget();
		if (!target || !this.message.id || this.sendingCorrection()) return;
		this.sendingCorrection.set(true);
		this.feedbackService
			.sendTranslationFeedback({
				conversationId: this.conversationId,
				messageId: this.message.id,
				translationIndex: target.context.translationIndex,
				isPositive: false,
				errorType: correction.errorType,
				segment: target.segment,
				segmentOffset: target.context.segmentOffset,
				correction: correction.correction,
				comment: correction.comment,
				sentence: target.context.sentence
			})
			.pipe(takeUntilDestroyed(this.destroyRef))
			.subscribe({
				next: () => {
					this.sendingCorrection.set(false);
					this.notif.success('translation-feedback.sent');
					this.sentCorrections.update(sent => [...sent, {segment: target.segment, correction: correction.correction, errorType: correction.errorType}]);
					this.addHighlight(SENT_HIGHLIGHT, target.range);
					// Un autre passage choisi entre-temps garde sa fenêtre et sa saisie.
					if (this.correctionTarget() !== target) return;
					document.getSelection()?.removeAllRanges();
					this.closeCorrection();
				},
				error: () => {
					this.sendingCorrection.set(false);
					this.notif.error('feedback.error');
				}
			});
	}

	startEdit(): void {
		if (!this.replayable) return;
		// Déjà ouvert (raccourci répété) : la saisie en cours est gardée, l'éditeur reprend seulement le focus, après
		// le rendu (panneau en surcouche refermé).
		if (this.editing) {
			setTimeout(() => this.editInput?.nativeElement.focus());
			return;
		}
		this.editedQuestion = this.message.message ?? '';
		this.editWidth = Math.max(this.host.nativeElement.offsetWidth, MIN_EDIT_WIDTH_PX);
		this.editing = true;
		// Aussi appelée hors du gabarit (raccourci clavier, F32).
		this.cdr.markForCheck();
		setTimeout(() => this.editInput?.nativeElement.focus());
	}

	cancelEdit(): void {
		this.editing = false;
	}

	submitEdit(): void {
		const question = this.editedQuestion.trim();
		if (!question || !this.replayable) return;
		this.editing = false;
		if (question !== this.message.message) {
			this.editQuestion.emit(question);
		}
	}

	submitEditOnEnter(event: Event): void {
		if ((event as KeyboardEvent).shiftKey) return;
		event.preventDefault();
		this.submitEdit();
	}

	/**
	 * Clic sur une pastille de citation : ouvre la source dans le panneau quand la page en a un, et met en évidence
	 * sa carte dans la liste des sources (focus sur la carte seulement sans panneau, qui prend lui-même le focus).
	 */
	showCitedSource(n: number): void {
		this.sourcePanelOpen = true;
		this.highlightedCitation = n;
		const sources = sortSourcesByCitation(this.message?.sources ?? []);
		const cited = sources.find(s => s.citation === n);
		const inViewer = !!this.viewer && SourceViewerStore.canOpen(cited);
		if (inViewer && cited) this.viewer?.open(cited, sources, this.message?.clientId);
		this.pendingFocusCitation = inViewer ? undefined : n;
		setTimeout(() => {
			this.citedSourceCard(n)?.scrollIntoView({block: 'nearest', behavior: 'smooth'});
			this.focusPendingCitation();
		});
	}

	/**
	 * Donne le focus à la carte de la source citée. Tant que la liste des sources se déplie, son contenu est masqué
	 * et ne peut pas recevoir le focus : nouvel essai à la fin du dépliement (`afterExpand`).
	 */
	focusPendingCitation(): void {
		if (this.pendingFocusCitation === undefined) return;
		const card = this.citedSourceCard(this.pendingFocusCitation);
		card?.focus({preventScroll: true});
		if (card && document.activeElement === card) this.pendingFocusCitation = undefined;
	}

	/** Passage surligné dans la réponse, en mode correction ou pendant le choix d'un passage. Une sélection vide (clic) ou ailleurs dans la page est ignorée. */
	private takeSelection(): void {
		const container = this.answer?.nativeElement;
		const selection = document.getSelection();
		if (!(this.correcting() || this.pickingPassage()) || !container || !selection?.rangeCount || selection.isCollapsed) return;
		const range = selection.getRangeAt(0);
		const startsInside = container.contains(range.startContainer);
		const endsInside = container.contains(range.endContainer);
		if (!startsInside && !endsInside) return;
		this.choosePassage(range, startsInside && endsInside ? textOffset(container, range.startContainer, range.startOffset) : -1);
	}

	/**
	 * Passage choisi (surligné ou saisi), qui commence à `start` dans le texte de la réponse (-1 : hors de la réponse).
	 * Sur une traduction, il doit être dans la traduction, sinon le bandeau le signale ; sur une réponse, n'importe où
	 * dans la réponse. Correction : ouvre la fenêtre de correction sous le passage ; choix : rend le passage à la fenêtre
	 * de feedback.
	 */
	private choosePassage(range: Range, start: number): void {
		const container = this.answer?.nativeElement;
		const body = this.answerBody?.nativeElement;
		if (!container || !body) return;
		const segment = range.toString();
		if (segment.length > FEEDBACK_TEXT_MAX_LENGTH) {
			this.showNotice('too-long');
			return;
		}
		const context = segment ? this.passageContext(container.textContent ?? '', start, segment.length) : undefined;
		if (!context) {
			if (this.correctable()) this.showNotice('outside');
			return;
		}
		this.notice.set(null);
		if (this.pickingPassage()) {
			document.getSelection()?.removeAllRanges();
			this.endPassagePick({segment, ...context});
			return;
		}
		const passage = range.getBoundingClientRect();
		const origin = body.getBoundingClientRect();
		const left = Math.min(passage.left - origin.left, body.clientWidth - CORRECTION_BOX_WIDTH_PX);
		this.correctionTarget.set({
			segment,
			range: range.cloneRange(),
			context,
			top: passage.bottom - origin.top + 4,
			left: Math.max(0, left)
		});
	}

	/** Phrase du passage dans sa traduction (sur une traduction) ou dans la réponse ; `undefined` : passage hors de portée. */
	private passageContext(text: string, start: number, length: number): PassageContext | undefined {
		const scope = this.correctable()
			? this.translationRanges.find(r => start >= r.start && start + length <= r.end)
			: start >= 0
				? {start: 0, end: text.length, translation: undefined, translationIndex: undefined}
				: undefined;
		if (!scope) return undefined;
		const locale = scope.translation?.metadata?.targetLanguage ?? this.message.lang;
		return {
			...sentenceContext(text.slice(scope.start, scope.end), start - scope.start, start - scope.start + length, locale),
			translationIndex: scope.translationIndex
		};
	}

	private endPassagePick(passage: FeedbackPassage | null): void {
		this.pickingPassage.set(false);
		this.removeHighlights(SCOPE_HIGHLIGHT);
		this.actions?.passagePicked(passage);
	}

	private showNotice(notice: PassageNotice): void {
		this.notice.set(notice);
		clearTimeout(this.noticeTimer);
		this.noticeTimer = setTimeout(() => this.notice.set(null), NOTICE_MS);
	}

	/** Le focus va à la saisie du passage, une fois le bandeau affiché. */
	private focusPassageInput(): void {
		setTimeout(() => this.passageInput?.nativeElement.focus());
	}

	private stopCorrection(): void {
		this.pickingPassage.set(false);
		this.correcting.set(false);
		this.correctionTarget.set(null);
		this.notice.set(null);
		this.typedPassage = '';
		this.removeHighlights(SCOPE_HIGHLIGHT);
	}

	private highlightTranslations(): void {
		const container = this.answer?.nativeElement;
		this.removeHighlights(SCOPE_HIGHLIGHT);
		if (!container) return;
		for (const {start, end} of this.translationRanges) {
			const range = rangeFromOffsets(container, start, end);
			if (range) this.addHighlight(SCOPE_HIGHLIGHT, range);
		}
	}

	/** Surlignage sans modifier le DOM rendu par `<markdown>` ; ignoré par un navigateur sans l'API. */
	private addHighlight(name: string, range: Range): void {
		if (typeof Highlight === 'undefined' || typeof CSS === 'undefined' || !CSS.highlights) return;
		let highlight = CSS.highlights.get(name);
		if (!highlight) {
			highlight = new Highlight();
			// Un passage corrigé reste visible dans la traduction surlignée.
			if (name === SENT_HIGHLIGHT) highlight.priority = 1;
			CSS.highlights.set(name, highlight);
		}
		highlight.add(range);
		this.highlighted.push({name, range});
	}

	private removeHighlights(name?: string): void {
		const removed = this.highlighted.filter(h => !name || h.name === name);
		for (const h of removed) CSS.highlights?.get(h.name)?.delete(h.range);
		this.highlighted = this.highlighted.filter(h => !removed.includes(h));
	}

	private citedSourceCard(n: number): HTMLElement | null {
		return this.host.nativeElement.querySelector<HTMLElement>(`[data-citation-source="${n}"]`);
	}

	/**
	 * Returns the number of sources available for the current message
	 * @returns number of sources or 0 if no sources available
	 */
	get sourcesCount(): number {
		return this.message?.sources?.length || 0;
	}

	/**
	 * Checks if the message has any sources to display
	 * @returns true if message has one or more sources
	 */
	get hasMultipleSources(): boolean {
		return this.sourcesCount > 0;
	}
}
