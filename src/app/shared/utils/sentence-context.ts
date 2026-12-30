/** Contexte d'un passage sélectionné dans une traduction, envoyé avec la correction. */
export interface SentenceContext {
	/** Phrase contenant le passage, ou phrases consécutives s'il en couvre plusieurs. */
	sentence: string;
	/** Position du passage dans `sentence`. */
	segmentOffset: number;
}

/** Longueur maximale de `sentence` : le backend rejette une phrase trop longue, et l'avis serait perdu. */
export const MAX_SENTENCE_CONTEXT = 300;

/**
 * Fin de segment qui n'est pas une fin de phrase : abréviation courante des textes administratifs (« art. », « al. »,
 * « Abs. », « M. »), initiale, ou numéro ordinal allemand (« ab dem 1. März »).
 */
const NOT_A_SENTENCE_END = /(?:^|[\s(])(?:\p{L}|\d{1,2}|art|al|let|lett|ch|cf|cfr|cpv|p|pp|ss|no|nr|abs|bst|ziff|vgl|bzw|mme|mlle|dr|prof)\.\s*$/iu;

/**
 * Phrase(s) contenant le passage `[start, end[` de `text`, découpées dans la langue de la
 * traduction (`Intl.Segmenter`). Une langue que le navigateur ne connaît pas est remplacée par sa langue par défaut.
 * Au-delà de `MAX_SENTENCE_CONTEXT`, seule une fenêtre centrée sur le passage est gardée.
 */
export function sentenceContext(text: string, start: number, end: number, locale?: string): SentenceContext {
	const sentences = splitSentences(text, locale);
	const first = sentences.findIndex(s => start < s.end);
	const firstIndex = first === -1 ? sentences.length - 1 : first;
	let lastIndex = firstIndex;
	while (lastIndex + 1 < sentences.length && end > sentences[lastIndex].end) lastIndex++;

	const raw = text.slice(sentences[firstIndex].start, sentences[lastIndex].end);
	const leading = raw.length - raw.trimStart().length;
	const sentence = raw.trim();
	const segmentOffset = Math.min(Math.max(0, start - sentences[firstIndex].start - leading), sentence.length);
	return sentence.length > MAX_SENTENCE_CONTEXT ? cropAround(sentence, segmentOffset, end - start) : {sentence, segmentOffset};
}

/** Fenêtre de `MAX_SENTENCE_CONTEXT` caractères centrée sur le passage ; un passage plus long est coupé à la fin. */
function cropAround(sentence: string, offset: number, length: number): SentenceContext {
	const margin = Math.floor((MAX_SENTENCE_CONTEXT - length) / 2);
	const from = margin < 0 ? offset : Math.min(Math.max(0, offset - margin), sentence.length - MAX_SENTENCE_CONTEXT);
	return {sentence: sentence.slice(from, from + MAX_SENTENCE_CONTEXT), segmentOffset: offset - from};
}

function splitSentences(text: string, locale?: string): {start: number; end: number}[] {
	const sentences: {start: number; end: number}[] = [];
	for (const {index, segment} of segmenter(locale).segment(text)) {
		const previous = sentences.at(-1);
		if (previous && NOT_A_SENTENCE_END.test(text.slice(previous.start, previous.end))) previous.end = index + segment.length;
		else sentences.push({start: index, end: index + segment.length});
	}
	return sentences.length ? sentences : [{start: 0, end: text.length}];
}

/** Découpage dans la langue donnée ; une langue que le navigateur ne connaît pas est remplacée par sa langue par défaut. */
export function segmenter(locale?: string, granularity: 'sentence' | 'word' = 'sentence'): Intl.Segmenter {
	try {
		return new Intl.Segmenter(locale, {granularity});
	} catch {
		return new Intl.Segmenter(undefined, {granularity});
	}
}
