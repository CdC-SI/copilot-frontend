import {TestbedHarnessEnvironment} from '@angular/cdk/testing/testbed';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {provideNativeDateAdapter} from '@angular/material/core';
import {MAT_DIALOG_DATA} from '@angular/material/dialog';
import {MatSelectHarness} from '@angular/material/select/testing';
import {provideTranslateService} from '@ngx-translate/core';
import {DialogRefMock, dialogRefMock, provideDialogRefMock, refresh} from '../../../../testing/admin';
import {SourceLanguageEditDialogComponent, SourceLanguageEditDialogData} from './source-language-edit-dialog.component';

describe('SourceLanguageEditDialogComponent', () => {
	let fixture: ComponentFixture<SourceLanguageEditDialogComponent>;
	let component: SourceLanguageEditDialogComponent;
	let ref: DialogRefMock;
	const element = (): HTMLElement => fixture.nativeElement;
	const submitButton = (): HTMLButtonElement => element().querySelectorAll<HTMLButtonElement>('mat-dialog-actions button')[1];

	const setup = (data: SourceLanguageEditDialogData = {}): void => {
		ref = dialogRefMock();
		TestBed.configureTestingModule({
			imports: [SourceLanguageEditDialogComponent],
			providers: [provideTranslateService({lang: 'fr'}), provideNativeDateAdapter(), provideDialogRefMock(ref), {provide: MAT_DIALOG_DATA, useValue: data}]
		});
		fixture = TestBed.createComponent(SourceLanguageEditDialogComponent);
		component = fixture.componentInstance;
		refresh(fixture);
	};

	it('ajoute une langue choisie parmi les codes ISO 639-1 absents du tableau, triés par nom', async () => {
		setup({existingCodes: ['ab', 'en']});
		const select = await TestbedHarnessEnvironment.loader(fixture).getHarness(MatSelectHarness);
		await select.open();
		const options = await Promise.all((await select.getOptions()).map(option => option.getText()));
		expect(options).toHaveLength(182);
		expect(options.slice(0, 2)).toEqual(['Afar (aa)', 'Afrikaans (af)']);
		expect(options).not.toContain('Anglais (en)');

		await select.clickOptions({text: 'Espagnol (es)'});
		component.form.patchValue({validatedOn: new Date(2026, 0, 5), remark: '  '});
		refresh(fixture);
		submitButton().click();

		expect(element().querySelector('h2')?.textContent).toBe('admin.sourceLanguages.create.title');
		expect(ref.close).toHaveBeenCalledWith({code: 'es', validatedOn: '2026-01-05', remark: null});
	});

	it('exige la langue et la date', () => {
		setup();
		component.form.markAllAsTouched();
		refresh(fixture);

		expect(Array.from(element().querySelectorAll('mat-error')).map(error => error.textContent?.trim())).toEqual([
			'admin.sourceLanguages.language.required',
			'admin.sourceLanguages.validatedOn.required'
		]);
		expect(submitButton().disabled).toBe(true);
		component.submit();
		expect(ref.close).not.toHaveBeenCalled();
	});

	it('modifie la date et la remarque sans changer le code', () => {
		setup({language: {code: 'es', validatedOn: '2026-01-15', remark: 'Testé'}});

		expect(component.options).toContainEqual({code: 'es', name: 'Espagnol'});

		expect(component.form.controls.code.disabled).toBe(true);
		expect(component.form.getRawValue()).toEqual({code: 'es', validatedOn: new Date(2026, 0, 15), remark: 'Testé'});
		component.form.patchValue({remark: ' Testé sur 30 décisions '});
		submitButton().click();

		expect(element().querySelector('h2')?.textContent).toBe('admin.sourceLanguages.edit.title');
		expect(ref.close).toHaveBeenCalledWith({code: 'es', validatedOn: '2026-01-15', remark: 'Testé sur 30 décisions'});
	});

	it('ferme sans résultat à l’annulation', () => {
		setup();

		element().querySelector<HTMLButtonElement>('mat-dialog-actions button')?.click();

		expect(ref.close).toHaveBeenCalledWith();
	});
});
