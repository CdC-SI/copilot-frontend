import {HttpErrorResponse} from '@angular/common/http';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {provideTranslateService} from '@ngx-translate/core';
import {Observable, Subject, of, throwError} from 'rxjs';
import {dialogRefMock, provideDialogRefMock, refresh} from '../../../../testing/admin';
import {UserEmailStatus, userEmailErrorKey} from '../../model/user-email';
import {UserMailService} from '../../services/user-mail.service';
import {UserMailDialogComponent} from './user-mail-dialog.component';

describe('UserMailDialogComponent', () => {
	let fixture: ComponentFixture<UserMailDialogComponent>;
	let component: UserMailDialogComponent;
	let service: {status: jest.Mock; requestCode: jest.Mock; verify: jest.Mock};
	const status = (patch: Partial<UserEmailStatus> = {}): UserEmailStatus => ({email: 'anna.muster@zas.admin.ch', verified: false, pending: false, ...patch});
	const failure = (code: string, httpStatus = 400): Observable<never> =>
		throwError(() => new HttpErrorResponse({status: httpStatus, error: {STATUS: httpStatus, MESSAGE: code, PATH: '/api/users/me/email'}}));
	const el = (): HTMLElement => fixture.nativeElement;
	const text = (selector: string): string => el().querySelector(selector)?.textContent.trim();
	const actions = (): string[] => Array.from(el().querySelectorAll('mat-dialog-actions button')).map(button => button.textContent.trim());
	const click = (label: string): void => {
		Array.from(el().querySelectorAll<HTMLButtonElement>('mat-dialog-actions button'))
			.find(button => button.textContent.trim() === label)
			.click();
		refresh(fixture);
	};
	const type = (value: string): HTMLInputElement => {
		const input = el().querySelector<HTMLInputElement>('input');
		input.value = value;
		input.dispatchEvent(new Event('input'));
		return input;
	};

	const setup = (initial: Observable<UserEmailStatus>): void => {
		service.status.mockReturnValue(initial);
		TestBed.configureTestingModule({
			imports: [UserMailDialogComponent],
			providers: [provideTranslateService(), provideDialogRefMock(dialogRefMock()), {provide: UserMailService, useValue: service}]
		});
		fixture = TestBed.createComponent(UserMailDialogComponent);
		component = fixture.componentInstance;
		refresh(fixture);
	};

	beforeEach(() => {
		service = {status: jest.fn(), requestCode: jest.fn(), verify: jest.fn()};
	});

	it('propose l’adresse suggérée, envoie le code puis valide l’adresse', () => {
		setup(of(status()));
		expect(component.step()).toBe('address');
		expect(el().querySelector<HTMLInputElement>('input').value).toBe('anna.muster@zas.admin.ch');
		expect(el().querySelector('.mail-address-warning')).toBeNull();

		service.requestCode.mockReturnValue(of(status({email: 'a.muster@zas.admin.ch', pending: true})));
		type('  a.muster@zas.admin.ch ');
		click('mail.address.send-code');

		expect(service.requestCode).toHaveBeenCalledWith('a.muster@zas.admin.ch');
		expect(component.step()).toBe('code');
		expect(text('mat-dialog-content p')).toBe('mail.address.code.sent');
		expect(actions()).toEqual(['mail.address.change', 'mail.address.resend', 'mail.address.verify', 'close']);

		service.verify.mockReturnValue(of(status({email: 'a.muster@zas.admin.ch', verified: true})));
		type('123456');
		click('mail.address.verify');

		expect(service.verify).toHaveBeenCalledWith('123456');
		expect(component.step()).toBe('verified');
		expect(text('.mail-address-success')).toBe('mail.address.verified.success');
		expect(text('.mail-address-current')).toBe('a.muster@zas.admin.ch');
	});

	it('envoie le code avec la touche Entrée et ne l’envoie pas pour une adresse invalide', () => {
		setup(of(status({email: null})));
		service.requestCode.mockReturnValue(of(status({pending: true})));

		type('pas-une-adresse').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'}));
		refresh(fixture);
		expect(service.requestCode).not.toHaveBeenCalled();
		expect(text('mat-error')).toBe('mail.address.email.invalid');

		type('').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'}));
		refresh(fixture);
		expect(text('mat-error')).toBe('mail.address.email.required');

		type('anna.muster@zas.admin.ch').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'}));
		expect(service.requestCode).toHaveBeenCalledWith('anna.muster@zas.admin.ch');
	});

	it('n’envoie qu’une demande à la fois', () => {
		setup(of(status()));
		const pending = new Subject<UserEmailStatus>();
		service.requestCode.mockReturnValue(pending);

		component.sendCode();
		component.sendCode();
		component.resend();
		component.verify();

		expect(service.requestCode).toHaveBeenCalledTimes(1);
		expect(service.verify).not.toHaveBeenCalled();
		pending.next(status({pending: true}));
		pending.complete();
		expect(component.busy()).toBe(false);
	});

	it('affiche l’adresse validée et permet d’en changer (avertissement)', () => {
		setup(of(status({verified: true})));
		expect(component.step()).toBe('verified');
		expect(el().querySelector('.mail-address-success')).toBeNull();
		expect(actions()).toEqual(['mail.address.change', 'close']);

		click('mail.address.change');

		expect(component.step()).toBe('address');
		expect(el().querySelector<HTMLInputElement>('input').value).toBe('anna.muster@zas.admin.ch');
		expect(text('.mail-address-warning')).toBe('mail.address.replace.warning');
	});

	it('reprend la saisie du code en attente, renvoie le code et signale le délai de renvoi (429)', () => {
		setup(of(status({pending: true})));
		expect(component.step()).toBe('code');
		component.code.setValue('123456');

		service.requestCode.mockReturnValue(of(status({pending: true})));
		click('mail.address.resend');
		expect(service.requestCode).toHaveBeenCalledWith('anna.muster@zas.admin.ch');
		expect(text('.mail-address-success')).toBe('mail.address.code.resent');
		expect(component.code.value).toBe('');

		service.requestCode.mockReturnValue(failure('CODE_RESEND_DELAY', 429));
		click('mail.address.resend');
		expect(el().querySelector('.mail-address-success')).toBeNull();
		expect(text('[role="alert"]')).toBe('mail.address.errors.CODE_RESEND_DELAY');
		expect(component.step()).toBe('code');
	});

	it('refuse un code mal formé et affiche l’erreur du backend sur un code incorrect', () => {
		setup(of(status({pending: true})));

		type('12a');
		click('mail.address.verify');
		expect(service.verify).not.toHaveBeenCalled();
		expect(text('mat-error')).toBe('mail.address.code.invalid');

		service.verify.mockReturnValue(failure('CODE_INVALID'));
		type('654321');
		click('mail.address.verify');
		expect(text('[role="alert"]')).toBe('mail.address.errors.CODE_INVALID');
		expect(component.step()).toBe('code');

		click('mail.address.change');
		expect(component.step()).toBe('address');
		expect(component.errorKey()).toBeNull();
	});

	it('signale l’échec de la lecture et permet de réessayer', () => {
		setup(failure('USER_NOT_FOUND', 404));
		expect(component.step()).toBe('error');
		expect(text('[role="alert"]')).toBe('mail.address.errors.USER_NOT_FOUND');

		service.status.mockReturnValue(of(status({verified: true})));
		click('mail.address.retry');

		expect(component.step()).toBe('verified');
		expect(el().querySelector('[role="alert"]')).toBeNull();
	});

	it.each([
		[new HttpErrorResponse({status: 400, error: {MESSAGE: 'EMAIL_DOMAIN_NOT_ALLOWED'}}), 'mail.address.errors.EMAIL_DOMAIN_NOT_ALLOWED'],
		[new HttpErrorResponse({status: 502, error: {MESSAGE: 'MAIL_SEND_FAILED'}}), 'mail.address.errors.MAIL_SEND_FAILED'],
		[new HttpErrorResponse({status: 400, error: {MESSAGE: 'AUTRE'}}), 'mail.address.errors.generic'],
		[new HttpErrorResponse({status: 0, error: null}), 'mail.address.errors.generic'],
		[new Error('réseau'), 'mail.address.errors.generic']
	])('traduit l’erreur %#', (error, key) => {
		expect(userEmailErrorKey(error)).toBe(key);
	});
});
