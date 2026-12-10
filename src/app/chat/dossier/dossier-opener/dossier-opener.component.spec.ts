import {signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {provideNoopAnimations} from '@angular/platform-browser/animations';
import {provideTranslateService} from '@ngx-translate/core';
import {DossierStore} from '../dossier.store';
import {DossierOpenerComponent} from './dossier-opener.component';

describe('DossierOpenerComponent', () => {
	let fixture: ComponentFixture<DossierOpenerComponent>;
	let store: {
		opening: ReturnType<typeof signal<boolean>>;
		openError: ReturnType<typeof signal<'invalid' | 'unavailable' | 'error' | null>>;
		open: jest.Mock;
		cancelOpening: jest.Mock;
	};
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
			open: jest.fn(),
			cancelOpening: jest.fn()
		};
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

	it('abandonne à sa fermeture l’ouverture qu’elle a demandée, si elle est en cours', () => {
		store.opening.set(true);
		fixture.destroy();
		expect(store.cancelOpening).not.toHaveBeenCalled();
		element().remove();

		fixture = TestBed.createComponent(DossierOpenerComponent);
		fixture.detectChanges();
		store.opening.set(false);
		submit('756.1234.5678.97');
		store.opening.set(true);
		fixture.destroy();

		expect(store.cancelOpening).toHaveBeenCalledTimes(1);
	});
});
