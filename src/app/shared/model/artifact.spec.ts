import {artifactFileName} from './artifact';

describe('artifactFileName', () => {
	it.each([
		['Courrier à M. Dupont', 'docx', 'Courrier à M. Dupont.docx'],
		['a/b\\c:d*e?f"g<h>i|j\u0001k', 'pdf', 'a_b_c_d_e_f_g_h_i_j_k.pdf'],
		['   ', 'pdf', 'document.pdf'],
		['x'.repeat(120), 'docx', `${'x'.repeat(100)}.docx`]
	] as const)('%s → %s', (title, format, expected) => {
		expect(artifactFileName(title, format)).toBe(expected);
	});
});
