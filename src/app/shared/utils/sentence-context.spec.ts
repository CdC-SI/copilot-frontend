import {sentenceContext} from './sentence-context';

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
});
