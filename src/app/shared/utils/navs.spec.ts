import {formatNavs, isValidNavs} from './navs';

describe('formatNavs', () => {
	it.each([
		['7561234567897', '756.1234.5678.97'],
		['756.1234.5678.97', '756.1234.5678.97'],
		['756 1234 5678 97', '756.1234.5678.97'],
		['756-1234-5678-97', '756.1234.5678.97']
	])('formate %s', (value, expected) => {
		expect(formatNavs(value)).toBe(expected);
	});

	it.each(['123', '7571234567897', '75612345678970', 'abc'])('laisse %s inchangé', value => {
		expect(formatNavs(value)).toBe(value);
	});
});

describe('isValidNavs', () => {
	it.each(['7561234567897', '756.1234.5678.97', '756 9217 0769 85', '756-0000-0000-02'])('accepte %s', value => {
		expect(isValidNavs(value)).toBe(true);
	});

	it.each(['756.1234.5678.98', '757.1234.5678.97', '756.1234.5678.9', '756.1234.5678.970', 'abc', ''])('refuse %s', value => {
		expect(isValidNavs(value)).toBe(false);
	});
});
