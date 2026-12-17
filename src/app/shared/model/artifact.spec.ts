import {artifactFileName, presentationSlides} from './artifact';

describe('artifactFileName', () => {
	it.each([
		['Courrier à M. Dupont', 'docx', 'Courrier à M. Dupont.docx'],
		['a/b\\c:d*e?f"g<h>i|j\u0001k', 'pdf', 'a_b_c_d_e_f_g_h_i_j_k.pdf'],
		['   ', 'pdf', 'document.pdf'],
		['x'.repeat(120), 'docx', `${'x'.repeat(100)}.docx`],
		['Deck', 'pptx', 'Deck.pptx']
	] as const)('%s → %s', (title, format, expected) => {
		expect(artifactFileName(title, format)).toBe(expected);
	});
});

describe('presentationSlides', () => {
	it('lit les diapositives du plan et ignore celles sans titre', () => {
		const plan = JSON.stringify({slides: [{layout: 'title', title: 'Deck'}, {layout: 'content'}, null, {layout: 'content', title: 'Suite', notes: 'n'}]});

		expect(presentationSlides(plan)).toEqual([
			{layout: 'title', title: 'Deck'},
			{layout: 'content', title: 'Suite', notes: 'n'}
		]);
	});

	it.each([undefined, '', '# Markdown', '{"slides":"x"}', 'null'])('plan illisible %p → aucune diapositive', content => {
		expect(presentationSlides(content)).toEqual([]);
	});
});
