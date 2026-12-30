import {FeedbackPassage} from './feedback';

/** Type d'erreur signalé sur un passage d'une traduction de zia-translation (typologie MQM simplifiée). */
export type TranslationErrorType = 'TERMINOLOGY' | 'UNTRANSLATED' | 'OMISSION' | 'ADDITION' | 'GRAMMAR' | 'STYLE' | 'NUMBERS_NAMES' | 'OTHER';

/** Ordre de la liste proposée à l'utilisateur. */
export const TRANSLATION_ERROR_TYPES: TranslationErrorType[] = [
	'TERMINOLOGY',
	'UNTRANSLATED',
	'OMISSION',
	'ADDITION',
	'GRAMMAR',
	'STYLE',
	'NUMBERS_NAMES',
	'OTHER'
];

/** Traduction produite par zia-translation pendant le tour (un élément par appel de `translate_text`). */
export interface TranslationMeta {
	sourceText: string;
	translatedText: string;
	metadata?: {
		model?: string;
		promptName?: string;
		promptVersion?: string;
		/** Nom de la langue source, dans la langue cible (« Allemand »), comme le pied de page des PDF. */
		sourceLanguage?: string;
		targetLanguage?: string;
	};
}

/**
 * Feedback sur une traduction de zia-translation (`POST /conversations/feedbacks?type=translation`).
 * 👍 : commentaire, sur la traduction entière ou un passage ; 👎 : une erreur sur un passage (`segment` et `errorType`).
 */
export interface TranslationFeedback extends Partial<FeedbackPassage> {
	conversationId: string;
	messageId: string;
	/** Rang de la traduction notée dans celles du message : le backend l'exige dès qu'il y en a plusieurs. */
	translationIndex: number;
	isPositive: boolean;
	errorType?: TranslationErrorType;
	correction?: string;
	comment?: string;
}
