import {TestBed} from '@angular/core/testing';
import {TranslateService, provideTranslateService} from '@ngx-translate/core';
import {ISO_639_1_CODES, injectCurrentLang, languageName} from './language-name';

describe('languageName', () => {
	it.each([
		['es', 'fr', 'Espagnol'],
		['es', 'de', 'Spanisch'],
		['es', 'it', 'Spagnolo'],
		['zz', 'fr', 'ZZ'],
		['code invalide', 'fr', 'CODE INVALIDE'],
		['es', 'langue invalide', 'ES']
	])('%s en %s → %s', (code, locale, expected) => {
		expect(languageName(code, locale)).toBe(expected);
	});

	it('nomme chaque code ISO 639-1 proposé', () => {
		expect(ISO_639_1_CODES).toHaveLength(184);
		expect(ISO_639_1_CODES.filter(code => languageName(code, 'fr') === code.toUpperCase())).toEqual([]);
	});
});

describe('injectCurrentLang', () => {
	it('suit la langue de l’interface', () => {
		TestBed.configureTestingModule({providers: [provideTranslateService({lang: 'fr'})]});
		const lang = TestBed.runInInjectionContext(() => injectCurrentLang());
		expect(lang()).toBe('fr');

		TestBed.inject(TranslateService).use('de');

		expect(lang()).toBe('de');
	});
});
