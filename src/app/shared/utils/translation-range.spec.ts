import {TranslationMeta} from '../model/translation-feedback';
import {findTranslations, rangeFromOffsets, textOffset} from './translation-range';

const meta = (translatedText: string): TranslationMeta => ({sourceText: 'Quelltext', translatedText});

describe('findTranslations', () => {
	it('retrouve la traduction après la phrase de l’agent, malgré des espacements différents', () => {
		const text = 'Voici la traduction :\nL’allocation est versée.\nElle est mensuelle.';
		const translation = meta('L’allocation est versée. Elle est mensuelle.');

		expect(findTranslations(text, [translation])).toEqual([{start: 22, end: text.length, translation, translationIndex: 0}]);
	});

	it('retrouve deux traductions, dans l’ordre du texte, même identiques', () => {
		const text = 'Première : Bonjour. Seconde : Bonjour.';
		const [first, second] = [meta('Bonjour.'), meta('Bonjour.')];

		expect(findTranslations(text, [first, second]).map(r => r.start)).toEqual([11, 30]);
	});

	it('garde le rang d’origine : ordre du texte différent, traduction introuvable', () => {
		const ranges = findTranslations('Salut. Bonjour.', [meta('Bonjour.'), meta('Reformulée.'), meta('Salut.')]);

		expect(ranges.map(r => r.translationIndex)).toEqual([2, 0]);
	});

	it('ignore une traduction introuvable ou vide', () => {
		expect(findTranslations('L’agent a reformulé la traduction.', [meta('Texte traduit (1+1).'), meta('  ')])).toEqual([]);
		expect(findTranslations('Texte', undefined)).toEqual([]);
	});
});

describe('textOffset et rangeFromOffsets', () => {
	let container: HTMLElement;

	beforeEach(() => {
		container = document.createElement('div');
		container.innerHTML = '<p>Voici la traduction :</p><p>Elle est <strong>versée</strong> chaque mois.</p>';
	});

	it('convertissent un point du DOM en position dans le texte et inversement', () => {
		const strong = container.querySelector('strong').firstChild;
		expect(textOffset(container, strong, 2)).toBe('Voici la traduction :Elle est ve'.length);

		const range = rangeFromOffsets(container, 21, 36);
		expect(range?.toString()).toBe('Elle est versée');
	});

	it('renvoie null au-delà du texte', () => {
		expect(rangeFromOffsets(container, 0, 500)).toBeNull();
	});
});
