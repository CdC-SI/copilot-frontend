import {ComponentFixture, TestBed} from '@angular/core/testing';
import {provideTranslateService} from '@ngx-translate/core';
import {TranslationCorrection, TranslationCorrectionComponent} from './translation-correction.component';

describe('TranslationCorrectionComponent', () => {
	let fixture: ComponentFixture<TranslationCorrectionComponent>;
	let submitted: TranslationCorrection[];
	let cancelled: number;

	const element = <T extends Element>(selector: string): T => fixture.nativeElement.querySelector(selector);
	const select = (): HTMLSelectElement => element('select');
	const validate = (): HTMLButtonElement => element('button[type="submit"]');
	const type = (value: string, selector = 'input'): void => {
		const field = element<HTMLInputElement>(selector);
		field.value = value;
		field.dispatchEvent(new Event('input'));
	};
	const chooseType = (index: number): void => {
		select().selectedIndex = index;
		select().dispatchEvent(new Event('change'));
		fixture.detectChanges();
	};

	beforeEach(() => {
		TestBed.configureTestingModule({imports: [TranslationCorrectionComponent], providers: [provideTranslateService()]});
		fixture = TestBed.createComponent(TranslationCorrectionComponent);
		fixture.componentRef.setInput('segment', 'indemnité d’impuissance');
		submitted = [];
		cancelled = 0;
		fixture.componentInstance.submitted.subscribe(c => submitted.push(c));
		fixture.componentInstance.cancelled.subscribe(() => cancelled++);
		fixture.detectChanges();
	});

	it('montre le passage, propose les 8 types et place le focus sur le type', () => {
		expect(element('q').textContent).toBe('indemnité d’impuissance');
		expect(Array.from(select().options).map(o => o.textContent.trim())).toEqual([
			'',
			...['TERMINOLOGY', 'UNTRANSLATED', 'OMISSION', 'ADDITION', 'GRAMMAR', 'STYLE', 'NUMBERS_NAMES', 'OTHER'].map(t => `translation-feedback.type.${t}`)
		]);
		expect(document.activeElement).toBe(select());
	});

	it('active Valider une fois le type choisi, en affiche l’aide, et émet la correction sans espaces superflus', () => {
		expect(validate().disabled).toBe(true);

		chooseType(1);
		type('  allocation pour impotent ');
		type('terme officiel', 'textarea');
		fixture.detectChanges();

		expect(element('mat-hint').textContent.trim()).toBe('translation-feedback.hint.TERMINOLOGY');
		expect(validate().disabled).toBe(false);
		validate().click();

		expect(submitted).toEqual([{errorType: 'TERMINOLOGY', correction: 'allocation pour impotent', comment: 'terme officiel'}]);
	});

	it('n’envoie pas de correction vide (passage ajouté à retirer)', () => {
		chooseType(4);
		validate().click();
		expect(submitted).toEqual([{errorType: 'ADDITION', correction: undefined, comment: undefined}]);
	});

	it('signale une correction ou un commentaire trop long et bloque l’envoi', () => {
		chooseType(1);
		type('x'.repeat(2001), 'textarea');
		fixture.detectChanges();

		expect(element('mat-error').textContent.trim()).toBe('feedback.text.too-long');
		expect(validate().disabled).toBe(true);
		fixture.componentInstance.submit();
		expect(submitted).toEqual([]);

		type('x'.repeat(2000), 'textarea');
		fixture.detectChanges();
		expect(element('mat-error')).toBeNull();
		expect(validate().disabled).toBe(false);
	});

	it('désactive Valider pendant l’envoi', () => {
		chooseType(1);
		fixture.componentRef.setInput('submitting', true);
		fixture.detectChanges();
		expect(validate().disabled).toBe(true);
	});

	it('se ferme sur Annuler ou Échap, et repart d’un formulaire vide pour un autre passage', () => {
		element<HTMLButtonElement>('button[type="button"]').click();
		fixture.nativeElement.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'}));
		expect(cancelled).toBe(2);

		chooseType(1);
		fixture.componentRef.setInput('segment', ' ');
		fixture.detectChanges();

		expect(fixture.componentInstance.form.controls.errorType.value).toBeNull();
		expect(submitted).toEqual([]);
	});
});
