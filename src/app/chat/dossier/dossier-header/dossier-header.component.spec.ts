import {Component, input, signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {MatIcon} from '@angular/material/icon';
import {provideNoopAnimations} from '@angular/platform-browser/animations';
import {provideTranslateService} from '@ngx-translate/core';
import {ObNotificationService} from '@oblique/oblique';
import {InsuredPerson} from '../../../shared/model/dossier';
import {DossierStore, Loadable} from '../dossier.store';
import {DossierHeaderComponent, ageOn} from './dossier-header.component';

@Component({selector: 'mat-icon', template: ''})
class MatIconStubComponent {
	readonly svgIcon = input<string>();
}

const person: InsuredPerson = {
	navs: '7561234567897',
	lastName: 'Muster',
	firstName: 'Anna',
	birthDate: '1980-02-01',
	sex: 'F',
	nationality: 'CH',
	navsActive: true,
	fictitious: false
};

describe('DossierHeaderComponent', () => {
	let fixture: ComponentFixture<DossierHeaderComponent>;
	let store: {
		navs: ReturnType<typeof signal<string | null>>;
		person: ReturnType<typeof signal<Loadable<InsuredPerson | null>>>;
		reload: jest.Mock;
		detach: jest.Mock;
		leave: jest.Mock;
	};
	let notification: {success: jest.Mock};
	const element = (): HTMLElement => fixture.nativeElement;
	const query = (selector: string): HTMLElement => element().querySelector<HTMLElement>(selector);
	const text = (): string => element().textContent?.replace(/\s+/g, ' ') ?? '';
	const render = (value: Loadable<InsuredPerson | null>): void => {
		store.person.set(value);
		fixture.detectChanges();
	};

	beforeEach(() => {
		store = {
			navs: signal<string | null>('756.1234.5678.97'),
			person: signal<Loadable<InsuredPerson | null>>({status: 'loading'}),
			reload: jest.fn(),
			detach: jest.fn(),
			leave: jest.fn()
		};
		notification = {success: jest.fn()};
		TestBed.configureTestingModule({
			imports: [DossierHeaderComponent],
			providers: [
				provideTranslateService(),
				provideNoopAnimations(),
				{provide: DossierStore, useValue: store},
				{provide: ObNotificationService, useValue: notification}
			]
		});
		TestBed.overrideComponent(DossierHeaderComponent, {remove: {imports: [MatIcon]}, add: {imports: [MatIconStubComponent]}});
		fixture = TestBed.createComponent(DossierHeaderComponent);
	});

	afterEach(() => fixture.destroy());

	it('affiche le NAVS pendant le chargement de l’assuré', () => {
		render({status: 'loading'});

		expect(query('#dossier-title').textContent).toContain('dossier.person.loading');
		expect(text()).toContain('756.1234.5678.97');
		expect(text()).not.toContain('dossier.person.birthDate');
	});

	it('met en avant l’identité de l’assuré, sans avertissement pour un NAVS actif et réel', () => {
		jest.useFakeTimers({now: new Date(2026, 0, 15)});
		render({status: 'ready', value: person});
		jest.useRealTimers();

		expect(query('#dossier-title').textContent?.trim()).toBe('Muster Anna');
		expect(text()).toContain('01.02.1980');
		expect(text()).toContain('dossier.person.age');
		expect(text()).toContain('CH');
		expect(element().querySelector('.dossier-badges')).toBeNull();
	});

	it('signale un NAVS inactif et des données fictives', () => {
		render({status: 'ready', value: {...person, navsActive: false, fictitious: true}});

		expect(query('.dossier-badges').textContent).toContain('dossier.person.navsInactive');
		expect(query('.dossier-badges').textContent).toContain('dossier.person.fictitious');
	});

	it('affiche un assuré inconnu, sans date de naissance lisible', () => {
		render({status: 'ready', value: null});
		expect(query('#dossier-title').textContent).toContain('dossier.person.unknown');

		render({status: 'ready', value: {...person, birthDate: ''}});
		expect(text()).not.toContain('dossier.person.age');
	});

	it('signale le service indisponible ou une autre erreur', () => {
		render({status: 'unavailable'});
		expect(query('#dossier-title').textContent).toContain('dossier.title');
		expect(query('[role="alert"]').textContent).toContain('dossier.unavailable');

		render({status: 'error'});
		expect(query('[role="alert"]').textContent).toContain('dossier.error');
	});

	it('confirme la copie du NAVS, et seulement si elle a réussi', () => {
		render({status: 'loading'});
		fixture.componentInstance.copied(false);
		expect(notification.success).not.toHaveBeenCalled();

		fixture.componentInstance.copied(true);
		expect(notification.success).toHaveBeenCalledWith('dossier.navs.copied');
	});

	it('recharge, détache ou ferme le dossier', () => {
		render({status: 'ready', value: person});

		query('.dossier-reload').click();
		query('.dossier-detach').click();
		query('.dossier-leave').click();

		expect(store.reload).toHaveBeenCalled();
		expect(store.detach).toHaveBeenCalled();
		expect(store.leave).toHaveBeenCalled();
	});

	it('calcule l’âge révolu', () => {
		expect(ageOn('1980-02-01', new Date(2026, 0, 31))).toBe(45);
		expect(ageOn('1980-02-01', new Date(2026, 1, 1))).toBe(46);
		expect(ageOn('1980-02-01', new Date(2026, 5, 1))).toBe(46);
		expect(ageOn('1980-06-15', new Date(2026, 5, 14))).toBe(45);
		expect(ageOn('inconnue', new Date(2026, 0, 1))).toBeNull();
	});
});
