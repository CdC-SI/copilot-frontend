import {HttpErrorResponse} from '@angular/common/http';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {provideTranslateService} from '@ngx-translate/core';
import {of, throwError} from 'rxjs';
import {DialogMock, dialogMock, provideDialogMock, provideFakeIcons, refresh} from '../../../testing/admin';
import {NotificationMock, notificationMock, provideNotificationMock} from '../../../testing/angular';
import {ConfirmDialogComponent} from '../../shared/components/confirm-dialog/confirm-dialog.component';
import {SourceLanguage} from '../../shared/model/source-language';
import {SourceLanguageService} from '../../shared/services/source-language.service';
import {SourceLanguageEditDialogComponent} from './source-language-edit-dialog/source-language-edit-dialog.component';
import {SourceLanguagesComponent} from './source-languages.component';

describe('SourceLanguagesComponent', () => {
	let fixture: ComponentFixture<SourceLanguagesComponent>;
	let component: SourceLanguagesComponent;
	let notifications: NotificationMock;
	let dialog: DialogMock;
	let service: {getAll: jest.Mock; create: jest.Mock; update: jest.Mock; delete: jest.Mock};
	const spanish: SourceLanguage = {code: 'es', validatedOn: '2026-01-15', remark: 'Testé sur des décisions AI'};
	const english: SourceLanguage = {code: 'en', validatedOn: '2025-12-01', remark: null};
	const element = (): HTMLElement => fixture.nativeElement;
	const rows = (): HTMLElement[] => Array.from(element().querySelectorAll<HTMLElement>('tr.mat-mdc-row'));
	const cells = (row: HTMLElement): string[] => Array.from(row.querySelectorAll('td')).map(cell => cell.textContent?.trim() ?? '');
	const rowButton = (row: number, index: number): HTMLButtonElement => rows()[row].querySelectorAll<HTMLButtonElement>('td button')[index];

	beforeEach(() => {
		notifications = notificationMock();
		dialog = dialogMock();
		service = {
			getAll: jest.fn(() => of([english, spanish])),
			create: jest.fn(() => of(spanish)),
			update: jest.fn(() => of(spanish)),
			delete: jest.fn(() => of(undefined))
		};
		TestBed.configureTestingModule({
			imports: [SourceLanguagesComponent],
			providers: [
				provideTranslateService({lang: 'fr'}),
				provideFakeIcons(),
				provideNotificationMock(notifications),
				provideDialogMock(dialog),
				{provide: SourceLanguageService, useValue: service}
			]
		});
		fixture = TestBed.createComponent(SourceLanguagesComponent);
		component = fixture.componentInstance;
		refresh(fixture);
	});

	it('liste les langues avec leur nom, leur date de validation et leur remarque', () => {
		expect(cells(rows()[0])).toEqual(['Anglais (en)', '01.12.2025', '', '']);
		expect(cells(rows()[1])).toEqual(['Espagnol (es)', '15.01.2026', 'Testé sur des décisions AI', '']);
		expect(rowButton(1, 0).getAttribute('aria-label')).toBe('admin.actions.edit.named');
	});

	it('indique une liste vide et notifie un échec de chargement', () => {
		service.getAll.mockReturnValue(of([]));
		component.reload();
		refresh(fixture);
		expect(rows().map(row => row.textContent?.trim())).toEqual(['admin.sourceLanguages.empty']);

		service.getAll.mockReturnValue(throwError(() => new Error('500')));
		component.reload();
		expect(notifications.error).toHaveBeenCalledWith('admin.sourceLanguages.load.error');
	});

	it('ajoute une langue depuis la modale puis recharge la liste', () => {
		dialog.result = spanish;

		element().querySelector<HTMLButtonElement>('.actions-bar button')?.click();

		expect(dialog.open).toHaveBeenCalledWith(SourceLanguageEditDialogComponent, {width: '500px', data: {existingCodes: ['en', 'es']}});
		expect(service.create).toHaveBeenCalledWith(spanish);
		expect(notifications.success).toHaveBeenCalledWith('admin.sourceLanguages.create.success');
		expect(service.getAll).toHaveBeenCalledTimes(2);
	});

	it('modifie une langue sans changer son code', () => {
		dialog.result = {code: 'es', validatedOn: '2026-02-01', remark: null};

		rowButton(1, 0).click();

		expect(dialog.open).toHaveBeenCalledWith(SourceLanguageEditDialogComponent, {width: '500px', data: {language: spanish}});
		expect(service.update).toHaveBeenCalledWith('es', {validatedOn: '2026-02-01', remark: null});
		expect(notifications.success).toHaveBeenCalledWith('admin.sourceLanguages.update.success');
	});

	it('ignore une annulation et notifie les échecs, dont une langue déjà présente', () => {
		component.openDialog();
		expect(service.create).not.toHaveBeenCalled();

		dialog.result = spanish;
		service.create.mockReturnValueOnce(throwError(() => new HttpErrorResponse({status: 409})));
		component.openDialog();
		service.create.mockReturnValueOnce(throwError(() => new HttpErrorResponse({status: 400})));
		component.openDialog();
		service.update.mockReturnValueOnce(throwError(() => new HttpErrorResponse({status: 404})));
		component.openDialog(spanish);

		expect(notifications.error.mock.calls).toEqual([
			['admin.sourceLanguages.create.conflict'],
			['admin.sourceLanguages.create.error'],
			['admin.sourceLanguages.update.error']
		]);
	});

	it('retire une langue après confirmation seulement', () => {
		rowButton(1, 1).click();
		expect(dialog.open).toHaveBeenCalledWith(ConfirmDialogComponent, expect.objectContaining({data: expect.objectContaining({type: 'warning'})}));
		expect(service.delete).not.toHaveBeenCalled();

		dialog.result = true;
		component.delete(spanish);
		expect(service.delete).toHaveBeenCalledWith('es');
		expect(notifications.success).toHaveBeenCalledWith('admin.sourceLanguages.delete.success');

		service.delete.mockReturnValue(throwError(() => new Error('500')));
		component.delete(spanish);
		expect(notifications.error).toHaveBeenCalledWith('admin.sourceLanguages.delete.error');
	});
});
