import {Component, input, signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {FormControl} from '@angular/forms';
import {MatIcon} from '@angular/material/icon';
import {provideNoopAnimations} from '@angular/platform-browser/animations';
import {provideTranslateService} from '@ngx-translate/core';
import {Observable, Subject, of} from 'rxjs';
import {SourceViewerStore} from '../../../shared/components/source-viewer/source-viewer.store';
import {DossierDocument, DossierDocuments} from '../../../shared/model/dossier';
import {DossierService} from '../../../shared/services/dossier.service';
import {ChatStore} from '../../chat.store';
import {DossierPane, DossierStore, Loadable} from '../dossier.store';
import {DossierDocumentsComponent} from './dossier-documents.component';

@Component({selector: 'mat-icon', template: ''})
class MatIconStubComponent {
	readonly svgIcon = input<string>();
}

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

describe('DossierDocumentsComponent', () => {
	let fixture: ComponentFixture<DossierDocumentsComponent>;
	let store: {
		conversationId: ReturnType<typeof signal<string | null>>;
		documents: ReturnType<typeof signal<Loadable<DossierDocuments>>>;
		pane: ReturnType<typeof signal<DossierPane>>;
		reload: jest.Mock;
	};
	let chat: {
		searchCtrl: FormControl;
		focusRequests: Subject<void>;
		closeForm: jest.Mock;
		send: jest.Mock;
		isGenerating: ReturnType<typeof signal<boolean>>;
		isUploading: ReturnType<typeof signal<boolean>>;
	};
	let viewer: {openFile: jest.Mock};
	let service: {file: jest.Mock};
	const element = (): HTMLElement => fixture.nativeElement;
	const query = <T extends HTMLElement = HTMLElement>(selector: string): T => element().querySelector<T>(selector);
	const queryAll = (selector: string): HTMLElement[] => Array.from(element().querySelectorAll<HTMLElement>(selector));
	const titles = (): (string | null)[] => queryAll('.document-title').map(title => title.textContent);
	const text = (): string => element().textContent?.replace(/\s+/g, ' ') ?? '';
	const render = (): void => fixture.detectChanges();
	const ready = (documents: DossierDocument[], patch: Partial<DossierDocuments> = {}): void => {
		store.documents.set({status: 'ready', value: {total: documents.length, truncated: false, documents, ...patch}});
		render();
	};
	const search = (value: string): void => {
		const input = query<HTMLInputElement>('input[type="search"]');
		input.value = value;
		input.dispatchEvent(new Event('input'));
		render();
	};

	beforeEach(() => {
		store = {
			conversationId: signal<string | null>('c1'),
			documents: signal<Loadable<DossierDocuments>>({status: 'loading'}),
			pane: signal<DossierPane>('documents'),
			reload: jest.fn()
		};
		chat = {
			searchCtrl: new FormControl(''),
			focusRequests: new Subject<void>(),
			closeForm: jest.fn(),
			send: jest.fn(),
			isGenerating: signal(false),
			isUploading: signal(false)
		};
		viewer = {openFile: jest.fn()};
		service = {file: jest.fn(() => of(new Blob()))};
		TestBed.configureTestingModule({
			imports: [DossierDocumentsComponent],
			providers: [
				provideTranslateService(),
				provideNoopAnimations(),
				{provide: DossierStore, useValue: store},
				{provide: ChatStore, useValue: chat},
				{provide: SourceViewerStore, useValue: viewer},
				{provide: DossierService, useValue: service}
			]
		});
		TestBed.overrideComponent(DossierDocumentsComponent, {remove: {imports: [MatIcon]}, add: {imports: [MatIconStubComponent]}});
		fixture = TestBed.createComponent(DossierDocumentsComponent);
	});

	afterEach(() => fixture.destroy());

	it('affiche le chargement, puis une erreur avec nouvel essai', () => {
		render();
		expect(text()).toContain('dossier.documents.loading');

		store.documents.set({status: 'unavailable'});
		render();
		expect(text()).toContain('dossier.unavailable');
		query('.documents-retry').click();
		expect(store.reload).toHaveBeenCalled();
	});

	it('signale un dossier sans document, sans recherche', () => {
		ready([]);

		expect(text()).toContain('dossier.documents.empty');
		expect(element().querySelector('input[type="search"]')).toBeNull();
	});

	it('regroupe les documents par année, les sans-date à part, et signale une liste tronquée', () => {
		ready(
			[
				aDocument(),
				aDocument({externalId: 'd2', date: '2025-01-10', description: '', type: 'Courrier', pages: null}),
				aDocument({externalId: 'd3', date: '2023-06-01', description: '', type: null}),
				aDocument({externalId: 'd4', date: null, description: 'Note'})
			],
			{total: 10, truncated: true}
		);

		expect(queryAll('.documents-year').map(year => year.textContent)).toEqual(['2025', '2023', 'dossier.documents.undated']);
		expect(titles()).toEqual(['Décision de rente', 'Courrier', 'd3', 'Note']);
		expect(query('.documents-count').textContent).toBe('10');
		expect(text()).toContain('04.03.2025');
		expect(text()).toContain('dossier.document.pages');
		expect(text()).toContain('dossier.documents.truncated');
	});

	it('filtre par type, puis revient à tous les documents', () => {
		ready([aDocument(), aDocument({externalId: 'd2', type: 'Courrier'}), aDocument({externalId: 'd3', type: null})]);
		expect(fixture.componentInstance.types()).toEqual([
			{type: 'Décision', count: 1},
			{type: 'Courrier', count: 1}
		]);
		const [all, decision, letter] = queryAll('.documents-type');
		expect(all.getAttribute('aria-pressed')).toBe('true');

		letter.click();
		render();
		expect(letter.getAttribute('aria-pressed')).toBe('true');
		expect(queryAll('.document').length).toBe(1);

		letter.click();
		render();
		expect(queryAll('.document').length).toBe(3);

		decision.click();
		all.click();
		render();
		expect(fixture.componentInstance.typeFilter()).toBeNull();
	});

	it('oublie le filtre quand la liste change, et ne le propose qu’à partir de deux types', () => {
		ready([aDocument(), aDocument({externalId: 'd2', type: 'Courrier'})]);
		fixture.componentInstance.typeFilter.set('Courrier');

		ready([aDocument()]);

		expect(fixture.componentInstance.typeFilter()).toBeNull();
		expect(element().querySelector('.documents-types')).toBeNull();
	});

	it('recherche dans le titre, le type, le commentaire et la date', () => {
		ready([
			aDocument(),
			aDocument({externalId: 'd2', description: 'Courrier', type: 'Lettre', comment: 'Rappel', date: '2024-12-01'}),
			aDocument({externalId: 'd3', description: 'Note', type: null, date: null})
		]);

		search('rappel');
		expect(titles()).toEqual(['Courrier']);
		search(' 04.03 ');
		expect(titles()).toEqual(['Décision de rente']);
		search('NOTE');
		expect(titles()).toEqual(['Note']);
		search('introuvable');
		expect(text()).toContain('dossier.documents.noMatch');
		search('');
		expect(titles()).toHaveLength(3);
	});

	it('ouvre un document dans la visionneuse', () => {
		ready([aDocument({description: '', type: null})]);

		query('.document-open').click();

		expect(viewer.openFile).toHaveBeenCalledWith('d1.pdf', expect.any(Function));
		const load = viewer.openFile.mock.calls[0][1] as () => Observable<Blob>;
		load().subscribe();
		expect(service.file).toHaveBeenCalledWith('c1', 'd1');

		store.conversationId.set(null);
		query('.document-open').click();
		expect(viewer.openFile).toHaveBeenCalledTimes(1);
	});

	it('demande aussitôt un résumé du document et affiche le chat', () => {
		ready([aDocument(), aDocument({externalId: 'd2', date: null})]);
		chat.closeForm.mockImplementation(() => expect(chat.searchCtrl.value).toBe(''));

		queryAll('.document-summarize')[0].click();
		expect(chat.closeForm).toHaveBeenCalled();
		expect(chat.searchCtrl.value).toBe('dossier.document.summarizePrompt');
		expect(chat.send).toHaveBeenCalledTimes(1);
		expect(store.pane()).toBe('chat');

		chat.closeForm.mockReset();
		queryAll('.document-summarize')[1].click();
		expect(chat.searchCtrl.value).toBe('dossier.document.summarizePromptNoDate');
	});

	it('prépare une question sur le document et donne le focus à la saisie, sans l’envoyer', () => {
		const focus = jest.fn();
		chat.focusRequests.subscribe(focus);
		ready([aDocument(), aDocument({externalId: 'd2', date: null})]);

		queryAll('.document-ask')[0].click();
		expect(chat.searchCtrl.value).toBe('dossier.document.askPrompt');
		expect(focus).toHaveBeenCalledTimes(1);
		expect(chat.send).not.toHaveBeenCalled();
		expect(store.pane()).toBe('chat');

		queryAll('.document-ask')[1].click();
		expect(chat.searchCtrl.value).toBe('dossier.document.askPromptNoDate');
	});

	it('désactive les actions du chat pendant une génération', () => {
		chat.isGenerating.set(true);
		ready([aDocument()]);

		expect(query<HTMLButtonElement>('.document-summarize').disabled).toBe(true);
		expect(query<HTMLButtonElement>('.document-ask').disabled).toBe(true);
		expect(query<HTMLButtonElement>('.document-open').disabled).toBe(false);
	});

	it('désactive le résumé pendant l’envoi d’une pièce jointe (la demande ne partirait pas)', () => {
		chat.isUploading.set(true);
		ready([aDocument()]);

		expect(query<HTMLButtonElement>('.document-summarize').disabled).toBe(true);
		expect(query<HTMLButtonElement>('.document-ask').disabled).toBe(false);
	});
});
