import {MessageSource} from './chat-history';

import {TranslationErrorType} from './translation-feedback';

export type FeedbackStatus = 'NEW' | 'TREATED' | 'OBSOLETE';

/** Ce que note un feedback de message : la réponse, ou la traduction de zia-translation qu'elle contient. */
export type FeedbackType = 'ANSWER' | 'TRANSLATION';

export type FeedbackCategory = 'WRONG_SOURCE' | 'WRONG_ANSWER' | 'INCOMPLETE_ANSWER';

export const FEEDBACK_STATUSES: FeedbackStatus[] = ['NEW', 'TREATED', 'OBSOLETE'];

/** Vues de l'administration des feedbacks : réponses entières, passages de réponse, traductions, sources. */
export type FeedbackView = 'ANSWERS' | 'PASSAGES' | 'TRANSLATIONS' | 'SOURCES';

export const FEEDBACK_VIEWS: FeedbackView[] = ['ANSWERS', 'PASSAGES', 'TRANSLATIONS', 'SOURCES'];

/** Feedbacks NEW par vue, toutes dates confondues (`GET /feedback/new-count`). */
export interface FeedbackNewCounts {
	answers: number;
	passages: number;
	translations: number;
	sources: number;
	total: number;
}

/** Categories selectable by the user when giving negative feedback on an LLM answer. */
export const ANSWER_FEEDBACK_CATEGORIES: FeedbackCategory[] = ['WRONG_ANSWER', 'INCOMPLETE_ANSWER'];

/** Categories selectable by the user when giving negative feedback on a source. */
export const SOURCE_FEEDBACK_CATEGORIES: FeedbackCategory[] = ['WRONG_SOURCE'];

/** Longueur maximale du passage, de la correction et du commentaire d'un feedback (limite du backend). */
export const FEEDBACK_TEXT_MAX_LENGTH = 2000;

/** Passage surligné dans une réponse (ou une traduction), avec sa phrase pour le situer. */
export interface FeedbackPassage {
	/** Peut n'être qu'une espace (omission dans une traduction). */
	segment: string;
	/** Position du passage dans `sentence`. */
	segmentOffset: number;
	/** Phrase(s) contenant le passage. */
	sentence: string;
	/** Rang, dans les traductions du message, de celle qui contient le passage ; absent : passage d'une réponse. */
	translationIndex?: number;
}

/** Feedback sur une réponse : sans passage, il remplace le précédent ; avec, il s'ajoute. */
export interface Feedback extends Partial<FeedbackPassage> {
	messageId: string;
	isPositive: boolean;
	comment?: string;
	conversationId?: string;
	question?: string;
	answer?: string;
	category?: FeedbackCategory;
}

export interface SourceFeedback {
	conversationId: string;
	messageId: string;
	documentId: string;
	isPositive: boolean;
	comment?: string;
	question?: string;
	answer?: string;
	category?: FeedbackCategory;
}

export interface IMessageFeedback {
	id: number;
	userUuid: string;
	conversationUuid: string;
	messageUuid: string;
	score: 1 | -1; // 1 POSITIVE, -1 NEGATIVE
	comment?: string;
	timestamp: string; // ISO date
	status: FeedbackStatus;
	category?: FeedbackCategory;
	// Denormalized for the detail dialog (mocked for now)
	/** TRANSLATION : texte source envoyé à zia-translation. */
	question?: string;
	/** TRANSLATION : traduction complète. */
	answer?: string;
	sources?: MessageSource[];
	feedbackType: FeedbackType;
	/** Passage surligné ; absent : le message entier. */
	segment?: string;
	sentence?: string;
	/** Rang de la traduction notée parmi celles du message (TRANSLATION). */
	translationIndex?: number;
	errorType?: TranslationErrorType;
	correction?: string;
	sourceLanguage?: string;
	targetLanguage?: string;
	model?: string;
	promptVersion?: string;
}

export interface ISourceFeedback {
	id: number;
	userUuid: string;
	conversationUuid: string;
	messageUuid: string;
	documentId: string;
	feedbackType: 'POSITIVE' | 'NEGATIVE';
	comment?: string;
	timestamp: string; // ISO date
	status: FeedbackStatus;
	category?: FeedbackCategory;
	// Optional denormalized
	documentTitle?: string;
	documentUrl?: string;
	question?: string;
	answer?: string;
}

/** Feedback listé dans l'administration : sur un message (réponse, passage, traduction) ou sur une source. */
export type FeedbackEntry = IMessageFeedback | ISourceFeedback;

/** Réglages de planification du rapport hebdomadaire des feedbacks. */
export interface FeedbackReportConfig {
	enabled: boolean;
	cronExpression: string;
	zoneId: string;
	recipients: string[];
	lookbackDays: number;
}
