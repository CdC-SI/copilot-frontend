import {Component, input, signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {FormControl} from '@angular/forms';
import {MatIcon} from '@angular/material/icon';
import {provideNoopAnimations} from '@angular/platform-browser/animations';
import {provideTranslateService} from '@ngx-translate/core';
import {Observable, Subject, of} from 'rxjs';
import {SourceViewerStore} from '../../shared/components/source-viewer/source-viewer.store';
import {DossierDocument, DossierDocuments, InsuredPerson} from '../../shared/model/dossier';
import {DossierService} from '../../shared/services/dossier.service';
import {ChatStore} from '../chat.store';
import {DossierPanelComponent} from './dossier-panel.component';
import {DossierStatus, DossierStore, Loadable} from './dossier.store';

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
	fictitious: true
};
const aDocument = (patch: Partial<DossierDocument> = {}): DossierDocument => ({
	externalId: 'd1',
	date: '2025-03-04',
	type: 'Décision',
	typeCode: 'DEC',
	description: 'Décision de rente',
	comment: '',
	pages: 2,
	businessItem: 'B1',
	...patch
});

describe('DossierPanelComponent', () => {
	let fixture: ComponentFixture<DossierPanelComponent>;
	let store: {
		status: ReturnType<typeof signal<DossierStatus>>;
		navs: ReturnType<typeof signal<string | null>>;
		person: ReturnType<typeof signal<Loadable<InsuredPerson | null>>>;
		documents: ReturnType<typeof signal<Loadable<DossierDocuments>>>;
		saving: ReturnType<typeof signal<boolean>>;
		saveError: ReturnType<typeof signal<'invalid' | 'unavailable' | 'error' | null>>;
		conversationId: ReturnType<typeof signal<string | null>>;
		close: jest.Mock;
		pin: jest.Mock;
		unpin: jest.Mock;
		reload: jest.Mock;
	};
	let chat: {searchCtrl: FormControl; focusRequests: Subject<void>; closeForm: jest.Mock};
	let viewer: {openFile: jest.Mock};
	let service: {file: jest.Mock};
	const element = (): HTMLElement => fixture.nativeElement;
	const query = <T extends Element = HTMLElement>(selector: string): T | null => element().querySelector<T>(selector);
	const queryAll = (selector: string): HTMLElement[] => Array.from(element().querySelectorAll<HTMLElement>(selector));
	const text = (): string => element().textContent?.replace(/\s+/g, ' ') ?? '';
	const render = (): void => fixture.detectChanges();
	const pinned = (documents: DossierDocument[], patch: Partial<DossierDocuments> = {}): void => {
		store.status.set('pinned');
		store.navs.set('756.1234.5678.97');
		store.person.set({status: 'ready', value: person});
		store.documents.set({status: 'ready', value: {total: documents.length, truncated: false, documents, ...patch}});
		render();
	};

	beforeEach(() => {
		store = {
			status: signal<DossierStatus>('loading'),
			navs: signal<string | null>(null),
			person: signal<Loadable<InsuredPerson | null>>({status: 'loading'}),
			documents: signal<Loadable<DossierDocuments>>({status: 'loading'}),
			saving: signal(false),
			saveError: signal<'invalid' | 'unavailable' | 'error' | null>(null),
			conversationId: signal<string | null>('c1'),
			close: jest.fn(),
			pin: jest.fn(),
			unpin: jest.fn(),
			reload: jest.fn()
		};
		chat = {searchCtrl: new FormControl(''), focusRequests: new Subject<void>(), closeForm: jest.fn()};
		viewer = {openFile: jest.fn()};
		service = {file: jest.fn(() => of(new Blob()))};
		TestBed.configureTestingModule({
			imports: [DossierPanelComponent],
			providers: [
				provideTranslateService(),
				provideNoopAnimations(),
				{provide: DossierStore, useValue: store},
				{provide: ChatStore, useValue: chat},
				{provide: SourceViewerStore, useValue: viewer},
				{provide: DossierService, useValue: service}
			]
		});
		TestBed.overrideComponent(DossierPanelComponent, {remove: {imports: [MatIcon]}, add: {imports: [MatIconStubComponent]}});
		fixture = TestBed.createComponent(DossierPanelComponent);
	});

	afterEach(() => fixture.destroy());

	it('affiche le chargement, puis une erreur avec nouvel essai', () => {
		render();
		expect(text()).toContain('dossier.loading');

		store.status.set('unavailable');
		render();
		expect(text()).toContain('dossier.unavailable');
		query('.dossier-retry')?.click();
		expect(store.reload).toHaveBeenCalled();
	});

	it('refuse un NAVS invalide et épingle un NAVS valide, formaté', () => {
		store.status.set('none');
		render();
		const form = query<HTMLFormElement>('form');

		fixture.componentInstance.navsCtrl.setValue('756.1234.5678.98');
		form.dispatchEvent(new Event('submit'));
		render();
		expect(text()).toContain('dossier.navs.invalid');
		expect(store.pin).not.toHaveBeenCalled();

		fixture.componentInstance.navsCtrl.setValue(' 756 1234 5678 97 ');
		form.dispatchEvent(new Event('submit'));
		expect(store.pin).toHaveBeenCalledWith('756.1234.5678.97');
	});

	it('efface le NAVS saisi au changement de conversation', () => {
		store.status.set('none');
		render();
		fixture.componentInstance.navsCtrl.setValue('756.1234.5678.97');

		store.conversationId.set('c2');
		render();
		expect(fixture.componentInstance.navsCtrl.value).toBe('');

		fixture.componentInstance.navsCtrl.setValue('756.1234.5678.97');
		store.conversationId.set(null);
		render();
		expect(fixture.componentInstance.navsCtrl.value).toBe('');
	});

	it('garde le NAVS saisi quand l’épinglage crée la conversation (nouvelle discussion)', () => {
		store.status.set('none');
		store.conversationId.set(null);
		render();
		store.pin.mockImplementation(() => store.conversationId.set('new'));
		fixture.componentInstance.navsCtrl.setValue('756.1234.5678.97');

		query<HTMLFormElement>('form')?.dispatchEvent(new Event('submit'));
		render();

		expect(store.pin).toHaveBeenCalledWith('756.1234.5678.97');
		expect(fixture.componentInstance.navsCtrl.value).toBe('756.1234.5678.97');
	});

	it('signale l’échec de l’épinglage et désactive l’envoi pendant l’enregistrement', () => {
		store.status.set('none');
		store.saveError.set('unavailable');
		store.saving.set(true);
		render();

		expect(query('[role=alert]')?.textContent).toContain('dossier.save.unavailable');
		expect(query<HTMLButtonElement>('.dossier-submit')?.disabled).toBe(true);
	});

	it('affiche la personne avec l’avertissement des données fictives, et retire le dossier', () => {
		pinned([]);

		expect(text()).toContain('756.1234.5678.97');
		expect(query('.dossier-fictitious')?.textContent).toContain('dossier.person.fictitious');
		expect(text()).toContain('Muster');
		expect(text()).toContain('01.02.1980');
		expect(text()).toContain('dossier.yes');
		expect(text()).toContain('dossier.documents.empty');

		fixture.componentInstance.navsCtrl.setValue('756');
		query('.dossier-remove')?.click();
		expect(store.unpin).toHaveBeenCalled();
		expect(fixture.componentInstance.navsCtrl.value).toBe('');
	});

	it('distingue la personne inconnue, réelle, en chargement ou en erreur', () => {
		pinned([]);
		store.person.set({status: 'ready', value: {...person, fictitious: false, navsActive: false}});
		render();
		expect(query('.dossier-fictitious')).toBeNull();
		expect(text()).toContain('dossier.no');

		store.person.set({status: 'ready', value: null});
		render();
		expect(text()).toContain('dossier.person.unknown');

		store.person.set({status: 'loading'});
		store.documents.set({status: 'loading'});
		render();
		expect(text()).toContain('dossier.person.loading');
		expect(text()).toContain('dossier.documents.loading');

		store.person.set({status: 'unavailable'});
		store.documents.set({status: 'error'});
		render();
		expect(text()).toContain('dossier.unavailable');
		expect(text()).toContain('dossier.error');
	});

	it('liste les documents, filtre par type et signale une liste tronquée', () => {
		pinned(
			[aDocument(), aDocument({externalId: 'd2', type: 'Courrier', description: '', date: null, pages: null}), aDocument({externalId: 'd3', type: null})],
			{
				total: 10,
				truncated: true
			}
		);

		expect(queryAll('.dossier-document-title').map(title => title.textContent)).toEqual(['Décision de rente', 'Courrier', 'Décision de rente']);
		expect(text()).toContain('04.03.2025');
		expect(text()).toContain('dossier.document.pages');
		expect(text()).toContain('dossier.documents.truncated');
		expect(query('mat-select')).not.toBeNull();
		expect(fixture.componentInstance.types()).toEqual(['Décision', 'Courrier']);

		fixture.componentInstance.typeFilter.set('Courrier');
		render();
		expect(queryAll('.dossier-document').length).toBe(1);

		pinned([aDocument()]);
		expect(fixture.componentInstance.typeFilter()).toBeNull();
		expect(query('mat-select')).toBeNull();
		expect(text()).not.toContain('dossier.documents.truncated');
	});

	it('ouvre un document dans le panneau des sources', () => {
		pinned([aDocument({description: '', type: null})]);

		query('.dossier-document-open')?.click();

		expect(viewer.openFile).toHaveBeenCalledWith('d1.pdf', expect.any(Function));
		const load = viewer.openFile.mock.calls[0][1] as () => Observable<Blob>;
		load().subscribe();
		expect(service.file).toHaveBeenCalledWith('c1', 'd1');

		store.conversationId.set(null);
		query('.dossier-document-open')?.click();
		expect(viewer.openFile).toHaveBeenCalledTimes(1);
	});

	it('prépare une question sur le document et donne le focus à la saisie, sans l’envoyer', () => {
		const focus = jest.fn();
		chat.focusRequests.subscribe(focus);
		pinned([aDocument(), aDocument({externalId: 'd2', date: null})]);

		queryAll('.dossier-document-ask')[0].click();
		expect(chat.searchCtrl.value).toBe('dossier.document.askPrompt');
		expect(focus).toHaveBeenCalledTimes(1);
		expect(store.close).not.toHaveBeenCalled();

		fixture.componentRef.setInput('overlay', true);
		render();
		queryAll('.dossier-document-ask')[1].click();
		expect(chat.searchCtrl.value).toBe('dossier.document.askPromptNoDate');
		expect(store.close).toHaveBeenCalledWith(false);
	});

	it('ferme le formulaire de suggestion actif, qui masquerait la saisie, avant d’y préparer la question', () => {
		pinned([aDocument()]);
		chat.closeForm.mockImplementation(() => expect(chat.searchCtrl.value).toBe(''));

		query('.dossier-document-ask')?.click();

		expect(chat.closeForm).toHaveBeenCalledTimes(1);
		expect(chat.searchCtrl.value).toBe('dossier.document.askPrompt');
	});

	it('se ferme par le bouton ou par Échap', () => {
		render();
		query('.dossier-close')?.click();
		const escape = new KeyboardEvent('keydown', {key: 'Escape', bubbles: true});
		const stop = jest.spyOn(escape, 'stopPropagation');
		element().dispatchEvent(escape);

		expect(stop).toHaveBeenCalled();
		expect(store.close).toHaveBeenCalledTimes(2);
	});
});
