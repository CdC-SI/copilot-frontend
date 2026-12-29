import {MAX_SENTENCE_CONTEXT, sentenceContext} from './sentence-context';

describe('sentenceContext', () => {
	const text = 'L’indemnité d’impuissance est versée dès le 1er mai. Elle est versée chaque mois. Le montant dépend du degré.';
	const at = (segment: string): [number, number] => [text.indexOf(segment), text.indexOf(segment) + segment.length];

	it('donne la phrase du passage et sa position dans la phrase', () => {
		expect(sentenceContext(text, ...at('impuissance'), 'fr')).toEqual({sentence: 'L’indemnité d’impuissance est versée dès le 1er mai.', segmentOffset: 14});
		expect(sentenceContext(text, ...at('chaque mois'), 'fr')).toEqual({sentence: 'Elle est versée chaque mois.', segmentOffset: 16});
	});

	it('garde toutes les phrases couvertes par le passage', () => {
		const context = sentenceContext(text, ...at('1er mai. Elle'), 'fr');
		expect(context.sentence).toBe('L’indemnité d’impuissance est versée dès le 1er mai. Elle est versée chaque mois.');
		expect(context.segmentOffset).toBe(text.indexOf('1er mai'));
	});

	it('accepte un passage d’une seule espace (omission) et en donne la position', () => {
		const start = text.indexOf(' chaque');
		const context = sentenceContext(text, start, start + 1, 'fr');
		expect(context.sentence).toBe('Elle est versée chaque mois.');
		expect(context.segmentOffset).toBe(15);
	});

	it('ne coupe pas après une abréviation, une initiale ou un ordinal allemand', () => {
		const legal = 'Selon l’art. 42 al. 1 LAVS, M. Dupont reçoit la rente. Elle est mensuelle.';
		expect(sentenceContext(legal, legal.indexOf('rente'), legal.indexOf('rente') + 5, 'fr').sentence).toBe(
			'Selon l’art. 42 al. 1 LAVS, M. Dupont reçoit la rente.'
		);

		const german = 'Die Entschädigung wird ab dem 1. März ausgerichtet. Sie wird monatlich ausbezahlt.';
		expect(sentenceContext(german, german.indexOf('März'), german.indexOf('März') + 4, 'de')).toEqual({
			sentence: 'Die Entschädigung wird ab dem 1. März ausgerichtet.',
			segmentOffset: 33
		});
	});

	it('traite un texte sans ponctuation comme une phrase', () => {
		expect(sentenceContext('allocation pour impotent', 0, 10, 'fr')).toEqual({sentence: 'allocation pour impotent', segmentOffset: 0});
	});

	it('se rabat sur la langue par défaut pour une langue inconnue', () => {
		expect(sentenceContext('Un. Deux.', 4, 8, 'pas une langue!').sentence).toBe('Deux.');
	});

	describe('phrase trop longue', () => {
		const filler = (length: number) => 'mot '.repeat(length / 4);

		it('garde telle quelle une phrase de la longueur maximale', () => {
			const sentence = 'a'.repeat(MAX_SENTENCE_CONTEXT);
			expect(sentenceContext(sentence, 290, 295, 'fr')).toEqual({sentence, segmentOffset: 290});
		});

		it.each([
			['au début', 0, 0],
			['au milieu', 2500, 145],
			['à la fin', 4990, 290]
		])('garde une fenêtre autour du passage %s', (_, start, segmentOffset) => {
			const passage = 'impuissant';
			const long = 'x'.repeat(start) + passage + 'x'.repeat(5000 - start - passage.length);
			const context = sentenceContext(long, start, start + passage.length, 'fr');

			expect(context.sentence).toHaveLength(MAX_SENTENCE_CONTEXT);
			expect(context.segmentOffset).toBe(segmentOffset);
			expect(context.sentence.slice(segmentOffset, segmentOffset + passage.length)).toBe(passage);
		});

		it('désigne l’occurrence choisie d’un mot répété', () => {
			const long = `${filler(2400)}rente un, rente deux, rente trois ${filler(2400)}`.trim();
			const start = long.indexOf('rente deux');
			const {sentence, segmentOffset} = sentenceContext(long, start, start + 5, 'fr');

			expect(sentence.length).toBeLessThanOrEqual(MAX_SENTENCE_CONTEXT);
			expect(sentence.indexOf('rente')).toBeLessThan(segmentOffset);
			expect(sentence.slice(segmentOffset)).toMatch(/^rente deux/);
		});

		it('garde le début d’un passage plus long que la limite', () => {
			const long = filler(5000).trim();
			expect(sentenceContext(long, 1000, 1400, 'fr')).toEqual({sentence: long.slice(1000, 1300), segmentOffset: 0});
		});
	});
});
