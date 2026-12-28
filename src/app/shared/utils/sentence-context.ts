/** Contexte d'un passage sélectionné dans une traduction, envoyé avec la correction. */
export interface SentenceContext {
	/** Phrase contenant le passage, ou phrases consécutives s'il en couvre plusieurs. */
	sentence: string;
	/** Position du passage dans `sentence`. */
	segmentOffset: number;
}

/**
 * Fin de segment qui n'est pas une fin de phrase : abréviation courante des textes administratifs (« art. », « al. »,
 * « Abs. », « M. »), initiale, ou numéro ordinal allemand (« ab dem 1. März »).
 */
const NOT_A_SENTENCE_END = /(?:^|[\s(])(?:\p{L}|\d{1,2}|art|al|let|lett|ch|cf|cfr|cpv|p|pp|ss|no|nr|abs|bst|ziff|vgl|bzw|mme|mlle|dr|prof)\.\s*$/iu;

/**
 * Phrase(s) contenant le passage `[start, end[` de `text`, découpées dans la langue de la
 * traduction (`Intl.Segmenter`). Une langue que le navigateur ne connaît pas est remplacée par sa langue par défaut.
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
	return {sentence, segmentOffset};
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

function segmenter(locale?: string): Intl.Segmenter {
	try {
		return new Intl.Segmenter(locale, {granularity: 'sentence'});
	} catch {
		return new Intl.Segmenter(undefined, {granularity: 'sentence'});
	}
}
