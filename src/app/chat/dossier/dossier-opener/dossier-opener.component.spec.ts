import {signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {provideNoopAnimations} from '@angular/platform-browser/animations';
import {provideTranslateService} from '@ngx-translate/core';
import {Subscription} from 'rxjs';
import {DossierStore} from '../dossier.store';
import {DossierOpenerComponent} from './dossier-opener.component';

describe('DossierOpenerComponent', () => {
	let fixture: ComponentFixture<DossierOpenerComponent>;
	let store: {
		opening: ReturnType<typeof signal<boolean>>;
		openError: ReturnType<typeof signal<'invalid' | 'unavailable' | 'error' | null>>;
		open: jest.Mock;
	};
	let request: Subscription;
	let closed: jest.Mock;
	const element = (): HTMLElement => fixture.nativeElement;
	const query = <T extends HTMLElement = HTMLElement>(selector: string): T => element().querySelector<T>(selector);
	const submit = (navs: string): void => {
		fixture.componentInstance.navsCtrl.setValue(navs);
		query('form').dispatchEvent(new Event('submit'));
		fixture.detectChanges();
	};

	beforeEach(() => {
		store = {
			opening: signal(false),
			openError: signal<'invalid' | 'unavailable' | 'error' | null>('error'),
			open: jest.fn(() => request)
		};
		request = new Subscription();
		TestBed.configureTestingModule({
			imports: [DossierOpenerComponent],
			providers: [provideTranslateService(), provideNoopAnimations(), {provide: DossierStore, useValue: store}]
		});
		fixture = TestBed.createComponent(DossierOpenerComponent);
		closed = jest.fn();
		fixture.componentInstance.closed.subscribe(closed);
		document.body.appendChild(element());
		fixture.detectChanges();
	});

	afterEach(() => {
		fixture.destroy();
		element().remove();
	});

	it('efface l’erreur précédente et donne le focus à la saisie', () => {
		expect(store.openError()).toBeNull();
		expect(document.activeElement).toBe(query('input'));
	});

	it('refuse un NAVS invalide et ouvre un NAVS valide, formaté', () => {
		submit('756.1234.5678.98');
		expect(element().textContent).toContain('dossier.navs.invalid');
		expect(store.open).not.toHaveBeenCalled();

		submit(' 756 1234 5678 97 ');
		expect(store.open).toHaveBeenCalledWith('756.1234.5678.97', expect.any(Function));
		expect(closed).not.toHaveBeenCalled();

		store.open.mock.calls[0][1]();
		expect(closed).toHaveBeenCalledWith('opened');
	});

	it('n’ouvre pas deux fois pendant l’ouverture, et signale son échec', () => {
		store.opening.set(true);
		store.openError.set('unavailable');
		fixture.detectChanges();

		submit('756.1234.5678.97');

		expect(store.open).not.toHaveBeenCalled();
		expect(query<HTMLButtonElement>('.opener-submit').disabled).toBe(true);
		expect(query('[role="alert"]').textContent).toContain('dossier.save.unavailable');
	});

	it('s’annule par le bouton ou par Échap, sans fermer autre chose', () => {
		query('.opener-cancel').click();
		const escape = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true});
		const stop = jest.spyOn(escape, 'stopPropagation');
		query('input').dispatchEvent(escape);

		expect(stop).toHaveBeenCalled();
		expect(closed).toHaveBeenCalledTimes(2);
		expect(closed).toHaveBeenCalledWith('cancelled');
	});

	it('abandonne à sa fermeture l’ouverture qu’elle a demandée, et seulement elle', () => {
		submit('756.1234.5678.97');
		expect(request.closed).toBe(false);

		fixture.destroy();

		expect(request.closed).toBe(true);
	});

	describe('perte du focus', () => {
		const leave = (relatedTarget: EventTarget | null): void => {
			query('input').dispatchEvent(new FocusEvent('focusout', {bubbles: true, relatedTarget}));
			fixture.detectChanges();
		};

		beforeEach(() => jest.spyOn(document, 'hasFocus').mockReturnValue(true));

		it('se referme sans signaler d’erreur quand le focus quitte le formulaire', () => {
			const outside = document.body.appendChild(document.createElement('button'));

			leave(outside);

			expect(closed).toHaveBeenCalledWith('dismissed');
			expect(element().querySelector('mat-error')).toBeNull();
			outside.remove();
		});

		it('reste ouverte quand le focus passe sur ses boutons, pendant l’ouverture ou vers une autre fenêtre', () => {
			leave(query('.opener-cancel'));

			store.opening.set(true);
			leave(null);

			store.opening.set(false);
			jest.mocked(document.hasFocus).mockReturnValue(false);
			leave(null);

			expect(closed).not.toHaveBeenCalled();
		});

		it('laisse un clic extérieur aboutir avant de se refermer, même si sa propagation est stoppée', () => {
			jest.useFakeTimers();
			const outside = document.body.appendChild(document.createElement('button'));
			const clicked = jest.fn((event: Event) => event.stopPropagation());
			outside.addEventListener('click', clicked);

			outside.dispatchEvent(new Event('pointerdown', {bubbles: true}));
			leave(outside);
			outside.click();
			expect(clicked).toHaveBeenCalled();
			expect(closed).not.toHaveBeenCalled();

			jest.runAllTimers();
			expect(closed).toHaveBeenCalledWith('dismissed');
			outside.remove();
			jest.useRealTimers();
		});

		it('ignore le clic qui l’a ouverte et une sélection relâchée hors de la saisie', () => {
			jest.useFakeTimers();
			document.body.click();
			query('input').dispatchEvent(new Event('pointerdown', {bubbles: true}));
			document.body.click();
			jest.runAllTimers();

			expect(closed).not.toHaveBeenCalled();
			jest.useRealTimers();
		});

		it('ne signale le NAVS invalide qu’après une tentative d’ouverture', () => {
			fixture.componentInstance.navsCtrl.markAsTouched();
			fixture.detectChanges();
			expect(element().querySelector('mat-error')).toBeNull();

			submit('');

			expect(element().textContent).toContain('dossier.navs.invalid');
		});
	});
});
