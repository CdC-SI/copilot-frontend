import {ChangeDetectionStrategy, Component, EventEmitter, Input, Output, TemplateRef, ViewChild, inject, signal} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {SpeechService} from '../../services/speech.service';
import {TranslatePipe, TranslateService} from '@ngx-translate/core';
import {FormControl, FormsModule, ReactiveFormsModule, Validators} from '@angular/forms';
import {IFaqItem} from '../../model/faq';
import {MatDialog, MatDialogActions, MatDialogClose, MatDialogContent, MatDialogTitle} from '@angular/material/dialog';
import {ObButtonDirective, ObIconButtonDirective, ObNotificationService} from '@oblique/oblique';
import {ChatMessage} from '../../model/chat-message';
import {FaqItemsService} from '../../services/faq-items.service';
import {ANSWER_FEEDBACK_CATEGORIES, FEEDBACK_TEXT_MAX_LENGTH, Feedback, FeedbackCategory, FeedbackPassage} from '../../model/feedback';
import {AuthenticationServiceV2} from '../../services/auth.service';
import {MatIcon} from '@angular/material/icon';
import {MatTooltip} from '@angular/material/tooltip';
import {CdkScrollable} from '@angular/cdk/scrolling';
import {FaqItemEditComponent} from '../faq-item-edit/faq-item-edit.component';
import {MatButton, MatIconButton} from '@angular/material/button';
import {MatRadioButton, MatRadioGroup} from '@angular/material/radio';
import {citationsToText, stripCitations} from '../../utils/citations';

@Component({
	selector: 'zco-message-action',
	templateUrl: './message-action.component.html',
	styleUrl: './message-action.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [
		MatIcon,
		MatTooltip,
		MatDialogTitle,
		CdkScrollable,
		MatDialogContent,
		FormsModule,
		FaqItemEditComponent,
		ReactiveFormsModule,
		MatDialogActions,
		MatButton,
		MatIconButton,
		MatDialogClose,
		ObIconButtonDirective,
		ObButtonDirective,
		MatRadioGroup,
		MatRadioButton,
		TranslatePipe
	]
})
export class MessageActionComponent {
	@Input() message: ChatMessage;
	@Input() previousMessage: ChatMessage;
	/** Dernière réponse de la conversation : l'action Régénérer est proposée. */
	@Input() regenerable = false;
	/** Réponse contenant une traduction de zia-translation retrouvée dans le texte : les pouces notent la traduction. */
	@Input() correctable = false;
	/** Mode correction actif sur la traduction : 👎 le termine. */
	@Input() correcting = false;
	@Output() readonly feedback: EventEmitter<Feedback> = new EventEmitter<Feedback>();
	@Output() readonly regenerate = new EventEmitter<void>();
	/** 👎 sur une traduction : entrée ou sortie du mode correction. */
	@Output() readonly correct = new EventEmitter<void>();
	/** « Sélectionner un passage » : la fenêtre se ferme le temps de surligner, puis `passagePicked` la rouvre. */
	@Output() readonly selectPassage = new EventEmitter<void>();

	@ViewChild('addFaqItemDialog') addFaqItemDialog: TemplateRef<any>;
	@ViewChild('feedbackDialog') feedbackDialog: TemplateRef<any>;
	feedBackTitle: string;
	faqItemFrmCtrl = new FormControl<IFaqItem>(null, [Validators.required]);
	feedbackFrmCtrl = new FormControl<string>(null, [Validators.required]);
	categoryFrmCtrl = new FormControl<FeedbackCategory>(null);
	isNegativeFeedback = false;
	/** Passage choisi pour le feedback en cours ; aucun : la réponse entière. */
	readonly passage = signal<FeedbackPassage | null>(null);
	readonly answerFeedbackCategories = ANSWER_FEEDBACK_CATEGORIES;
	/** Limite du commentaire (backend). */
	readonly maxCommentLength = FEEDBACK_TEXT_MAX_LENGTH;
	/** Lecture à voix haute en cours pour ce message. */
	readonly beingSpoken = signal(false);
	private readonly speechService = inject(SpeechService);
	private readonly translateService = inject(TranslateService);
	private readonly dialog = inject(MatDialog);
	private readonly faqItemsService = inject(FaqItemsService);
	private readonly notif = inject(ObNotificationService);
	private readonly authService = inject(AuthenticationServiceV2);

	constructor() {
		// Une autre lecture démarre : celle-ci est interrompue.
		this.speechService.speechStartEvent.pipe(takeUntilDestroyed()).subscribe(() => this.beingSpoken.set(false));
	}

	speak = (): void => {
		speechSynthesis.cancel();
		if (this.beingSpoken()) {
			this.beingSpoken.set(false);
			return;
		}

		this.speechService.speechStartEvent.next(true);
		this.beingSpoken.set(true);
		this.speakMessage(this.message);
	};
	speakMessage = (message: ChatMessage): void => {
		const speech = new SpeechSynthesisUtterance();
		speech.text = stripCitations(message.message);
		speech.rate = 1.5;
		speech.pitch = 1;
		speech.voice = this.speechService.getVoice(message.lang || this.translateService.getCurrentLang());
		speech.onend = () => this.beingSpoken.set(false);
		speechSynthesis.speak(speech);
	};

	openFeedbackDialog(positive: boolean) {
		this.feedbackFrmCtrl.reset();
		this.passage.set(null);
		this.isNegativeFeedback = !positive;
		this.categoryFrmCtrl.setValue(positive ? null : 'WRONG_ANSWER');
		this.feedBackTitle = this.correctable ? 'translation-feedback.positive' : positive ? 'feedback.positive' : 'feedback.negative';
		this.showFeedbackDialog();
	}

	get thumbsDownLabel(): string {
		if (!this.correctable) return 'bad.answer';
		return this.correcting ? 'translation-feedback.done' : 'translation-feedback.report';
	}

	/** 👎 : sur une traduction, le mode correction ; sinon la fenêtre de feedback. */
	thumbsDown(): void {
		if (this.correctable) this.correct.emit();
		else this.openFeedbackDialog(false);
	}

	/** Passage surligné (ou abandon : `null`) : la fenêtre de feedback rouvre, saisie conservée. */
	passagePicked(passage: FeedbackPassage | null): void {
		if (passage) this.passage.set(passage);
		this.showFeedbackDialog();
	}

	openFaqItemDialog() {
		this.faqItemFrmCtrl.reset();
		this.faqItemFrmCtrl.patchValue({
			id: this.previousMessage.faqItemId,
			text: this.previousMessage.message,
			answer: stripCitations(this.message.message),
			url: this.message.url,
			language: this.translateService.getCurrentLang()
		});
		this.dialog
			.open(this.addFaqItemDialog, {width: '800px'})
			.afterClosed()
			.subscribe(result => result && this.saveFaqItem(this.faqItemFrmCtrl.value));
	}

	saveFaqItem(faqItem: IFaqItem) {
		this.faqItemsService.add(faqItem).subscribe(next => {
			this.notif.success('edit.item.success');
		});
	}

	authenticatedAsExpert() {
		return this.authService.hasExpertRole();
	}

	copyAnswer(): void {
		if (!navigator.clipboard?.writeText) {
			this.notif.error('i18n.oblique.http.error.general');
			return;
		}
		void navigator.clipboard
			.writeText(this.answerAsText())
			.then(() => this.notif.success('copilot.answer.copied'))
			.catch(() => this.notif.error('i18n.oblique.http.error.general'));
	}

	/** Réponse copiée : citations `[n]` et liste des sources citées en fin de texte. */
	private answerAsText(): string {
		const t = (key: string): string => this.translateService.instant(key);
		return citationsToText(this.message.message, this.message.sources, t('chat.answer.copy.sources'), t('sourceList.meta.page'));
	}

	private showFeedbackDialog(): void {
		this.dialog
			.open(this.feedbackDialog, {width: '500px'})
			.afterClosed()
			.subscribe(result => {
				if (result === 'passage') this.selectPassage.emit();
				else if (result) this.giveFeedback(this.feedbackFrmCtrl.value, !this.isNegativeFeedback);
			});
	}

	private giveFeedback(comment: string, isPositive: boolean) {
		this.feedback.emit({
			messageId: this.message.id,
			question: this.previousMessage.message,
			answer: this.message.message,
			isPositive,
			comment,
			category: isPositive ? undefined : (this.categoryFrmCtrl.value ?? undefined),
			...this.passage()
		});
	}
}
