import {ComponentFixture, TestBed} from '@angular/core/testing';
import {provideTranslateService} from '@ngx-translate/core';
import {Observable, of, throwError} from 'rxjs';
import {detectAsyncChanges, provideTestIcons} from '../../testing/shared-components';
import {SourceLanguage} from '../shared/model/source-language';
import {SourceLanguageService} from '../shared/services/source-language.service';
import {TipsComponent} from './tips.component';

describe('TipsComponent', () => {
	let fixture: ComponentFixture<TipsComponent>;
	let getAll: jest.Mock;
	const section = (): HTMLElement | null => fixture.nativeElement.querySelector('.source-languages')?.closest('section') ?? null;

	const setup = async (languages: Observable<SourceLanguage[]>): Promise<void> => {
		getAll = jest.fn(() => languages);
		TestBed.configureTestingModule({
			imports: [TipsComponent],
			providers: [provideTranslateService({lang: 'fr'}), provideTestIcons(), {provide: SourceLanguageService, useValue: {getAll}}]
		});
		fixture = TestBed.createComponent(TipsComponent);
		await detectAsyncChanges(fixture);
	};

	it('liste les langues sources validées sans notification générique', async () => {
		await setup(
			of([
				{code: 'en', validatedOn: '2025-12-01', remark: null},
				{code: 'es', validatedOn: '2026-01-15', remark: 'Testé sur des décisions AI'}
			])
		);

		expect(getAll).toHaveBeenCalledWith(true);
		expect(section()?.querySelector('h3')?.textContent?.trim()).toBe('tips.sourceLanguages.title');
		expect(Array.from(section()?.querySelectorAll('li') ?? []).map(item => item.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
			'Anglais · tips.sourceLanguages.validatedOn',
			'Espagnol · tips.sourceLanguages.validatedOn Testé sur des décisions AI'
		]);
	});

	it('documente les raccourcis clavier', async () => {
		await setup(of([]));

		const shortcuts: HTMLElement = fixture.nativeElement.querySelector('zco-keyboard-shortcuts');
		expect(shortcuts.closest('section').querySelector('h3').textContent.trim()).toBe('shortcuts.title');
		expect(shortcuts.querySelectorAll('.shortcut').length).toBeGreaterThan(0);
	});

	it.each([
		['vide', of([])],
		['indisponible', throwError(() => new Error('500'))]
	])('masque la section si la liste est %s', async (_, languages) => {
		await setup(languages);

		expect(section()).toBeNull();
	});
});
