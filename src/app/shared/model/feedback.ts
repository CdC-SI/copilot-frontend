import {MessageSource} from './chat-history';

import {TranslationErrorType} from './translation-feedback';

export type FeedbackStatus = 'NEW' | 'TREATED' | 'OBSOLETE';

/** Ce que note un feedback de message : la réponse, ou la traduction de zia-translation qu'elle contient. */
export type FeedbackType = 'ANSWER' | 'TRANSLATION';

export type FeedbackCategory = 'WRONG_SOURCE' | 'WRONG_ANSWER' | 'INCOMPLETE_ANSWER';

export const FEEDBACK_STATUSES: FeedbackStatus[] = ['NEW', 'TREATED', 'OBSOLETE'];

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

export interface IDocumentFeedbackDetail {
	documentId: string;
	documentTitle?: string;
	documentUrl?: string;
	pos: number;
	neg: number;
	statusCounts: Record<FeedbackStatus, number>;
	feedbacks: ISourceFeedback[];
}

/** Réglages de planification du rapport hebdomadaire des feedbacks. */
export interface FeedbackReportConfig {
	enabled: boolean;
	cronExpression: string;
	zoneId: string;
	recipients: string[];
	lookbackDays: number;
}

export interface IFeedbackStats {
	total: number;
	positive: number;
	negative: number;
	positiveRate: number; // 0..1
	// time series at day granularity
	perDay: {date: string; positive: number; negative: number}[];
	// Top documents flagged (negatives first), include positives for context
	byDocument: {documentId: string; title: string; negatives: number; positives: number}[];
	/** Nombre de retours par statut ; pour le type ANSWER, les retours de source sont inclus. */
	byStatus: {status: FeedbackStatus; count: number}[];
}
