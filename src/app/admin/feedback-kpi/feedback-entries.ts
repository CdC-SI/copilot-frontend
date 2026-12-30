import {FeedbackEntry, FeedbackNewCounts, FeedbackStatus, FeedbackView, IMessageFeedback, ISourceFeedback} from '../../shared/model/feedback';

export type StatusFilter = 'ALL' | FeedbackStatus;

/** Feedbacks de la période, par origine. */
export interface FeedbackData {
	/** Feedbacks de type ANSWER : réponses entières et passages. */
	answers: IMessageFeedback[];
	translations: IMessageFeedback[];
	sources: ISourceFeedback[];
}

/** Filtres de la liste ; champ absent : pas de filtre. */
export interface FeedbackFilters {
	status: StatusFilter;
	category?: string;
	errorType?: string;
	/** Paire de langues (`languages`). */
	language?: string;
	documentId?: string;
}

export type FilterKey = Exclude<keyof FeedbackFilters, 'status'>;

/** Compteur de `GET /feedback/new-count` de chaque vue. */
export const NEW_COUNT_KEYS: Record<FeedbackView, keyof FeedbackNewCounts> = {
	ANSWERS: 'answers',
	PASSAGES: 'passages',
	TRANSLATIONS: 'translations',
	SOURCES: 'sources'
};

export function isSourceFeedback(entry: FeedbackEntry): entry is ISourceFeedback {
	return 'documentId' in entry;
}

export function isPositive(entry: FeedbackEntry): boolean {
	return isSourceFeedback(entry) ? entry.feedbackType === 'POSITIVE' : entry.score === 1;
}

export function documentLabel(entry: ISourceFeedback): string {
	return entry.documentTitle || entry.documentUrl || entry.documentId;
}

/** Langues d'une traduction, « source → cible ». */
export function languages(entry: FeedbackEntry): string {
	return isSourceFeedback(entry) || entry.feedbackType !== 'TRANSLATION' ? '' : `${entry.sourceLanguage ?? '?'} → ${entry.targetLanguage ?? '?'}`;
}

export function viewEntries(data: FeedbackData, view: FeedbackView): FeedbackEntry[] {
	switch (view) {
		case 'ANSWERS':
			return data.answers.filter(entry => !entry.segment);
		case 'PASSAGES':
			return data.answers.filter(entry => !!entry.segment);
		case 'TRANSLATIONS':
			return data.translations;
		default:
			return data.sources;
	}
}

/** Respecte les filtres autres que le statut. */
export function matchesFilters(entry: FeedbackEntry, filters: FeedbackFilters): boolean {
	return (
		(!filters.category || entry.category === filters.category) &&
		(!filters.errorType || (entry as IMessageFeedback).errorType === filters.errorType) &&
		(!filters.language || languages(entry) === filters.language) &&
		(!filters.documentId || (entry as ISourceFeedback).documentId === filters.documentId)
	);
}

/** Valeur de tri d'une colonne de la liste. */
export function sortValue(entry: FeedbackEntry, column: string): string | number {
	switch (column) {
		case 'timestamp':
			return new Date(entry.timestamp).getTime();
		case 'score':
			return isPositive(entry) ? 1 : 0;
		case 'document':
			return isSourceFeedback(entry) ? documentLabel(entry).toLowerCase() : '';
		case 'languages':
			return languages(entry);
		default:
			return String((entry as unknown as Record<string, unknown>)[column] ?? '');
	}
}
