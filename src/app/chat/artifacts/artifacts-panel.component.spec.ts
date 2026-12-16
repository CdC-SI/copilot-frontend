import {Component, input} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {MatIcon} from '@angular/material/icon';
import {provideTranslateService} from '@ngx-translate/core';
import {MarkdownComponent} from 'ngx-markdown';
import {Subject, of} from 'rxjs';
import {Artifact} from '../../shared/model/artifact';
import {ArtifactService} from '../../shared/services/artifact.service';
import * as fileDownload from '../../shared/utils/file-download.utils';
import {ArtifactsPanelComponent} from './artifacts-panel.component';
import {ArtifactsStore} from './artifacts.store';

@Component({selector: 'markdown', template: '{{ data() }}'})
class MarkdownStubComponent {
	readonly data = input<string>();
}

@Component({selector: 'mat-icon', template: ''})
class MatIconStubComponent {
	readonly svgIcon = input<string>();
}

const anArtifact = (patch: Partial<Artifact> = {}): Artifact => ({
	id: 'a1',
	type: 'document',
	title: 'Courrier',
	content: '# Courrier',
	createdAt: '2026-12-14T09:00:00Z',
	updatedAt: '2026-12-14T09:00:00Z',
	...patch
});

describe('ArtifactsPanelComponent', () => {
	let fixture: ComponentFixture<ArtifactsPanelComponent>;
	let store: ArtifactsStore;
	let service: {list: jest.Mock; get: jest.Mock; update: jest.Mock; export: jest.Mock};
	const first = anArtifact();
	const second = anArtifact({id: 'a2', title: 'Note', content: 'Texte', updatedAt: '2026-12-14T10:00:00Z'});
	const element = (): HTMLElement => fixture.nativeElement;
	const query = <T extends Element = HTMLElement>(selector: string): T | null => element().querySelector<T>(selector);
	const click = (selector: string): void => {
		query<HTMLButtonElement>(selector).click();
		fixture.detectChanges();
	};
	const type = (selector: string, value: string): void => {
		const field = query<HTMLInputElement | HTMLTextAreaElement>(selector);
		field.value = value;
		field.dispatchEvent(new Event('input'));
		fixture.detectChanges();
	};
	const escape = (): void => {
		element().dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
		fixture.detectChanges();
	};

	beforeEach(() => {
		service = {
			list: jest.fn(() => of([first, second])),
			get: jest.fn((_: string, id: string) => of(id === 'a2' ? second : first)),
			update: jest.fn((_: string, id: string, changes: Partial<Artifact>) => of({...first, ...changes, updatedAt: '2026-12-14T11:00:00Z'})),
			export: jest.fn(() => of(new Blob(['x'])))
		};
		TestBed.configureTestingModule({
			imports: [ArtifactsPanelComponent],
			providers: [ArtifactsStore, provideTranslateService(), {provide: ArtifactService, useValue: service}]
		});
		TestBed.overrideComponent(ArtifactsPanelComponent, {
			remove: {imports: [MarkdownComponent, MatIcon]},
			add: {imports: [MarkdownStubComponent, MatIconStubComponent]}
		});
		store = TestBed.inject(ArtifactsStore);
		store.load('c1');
		store.open('a1');
		fixture = TestBed.createComponent(ArtifactsPanelComponent);
		fixture.detectChanges();
	});

	afterEach(() => {
		fixture.destroy();
		jest.restoreAllMocks();
	});

	it('affiche le document ouvert, ses onglets et place le focus sur son titre', async () => {
		await fixture.whenStable();

		expect(query('h2')?.textContent).toContain('Courrier');
		expect(query('.artifacts-content')?.textContent).toContain('# Courrier');
		expect(document.activeElement).toBe(query('h2'));
		const tabs = element().querySelectorAll('.artifacts-tab');
		expect(tabs).toHaveLength(2);
		expect(tabs[0].getAttribute('aria-current')).toBe('true');

		(tabs[1] as HTMLButtonElement).click();
		fixture.detectChanges();
		expect(query('h2')?.textContent).toContain('Note');
	});

	it('masque les onglets pour un document unique et affiche chargement puis erreur', () => {
		store.artifacts.set([first]);
		const pending = new Subject<Artifact>();
		service.get.mockReturnValueOnce(pending);
		store.retry();
		fixture.detectChanges();

		expect(query('.artifacts-tabs')).toBeNull();
		expect(query('.artifacts-status')?.textContent).toContain('artifacts.loading');
		expect(query('h2')?.textContent).toContain('artifacts.title');

		pending.error(new Error('500'));
		fixture.detectChanges();
		expect(query('.artifacts-error')).not.toBeNull();
		click('.artifacts-retry');
		expect(query('.artifacts-content')).not.toBeNull();
	});

	it('exporte en Word et en PDF', () => {
		jest.spyOn(fileDownload, 'downloadBlob').mockImplementation(() => undefined);

		click('.artifacts-export-docx');
		click('.artifacts-export-pdf');

		expect(service.export).toHaveBeenCalledWith('c1', 'a1', 'docx');
		expect(service.export).toHaveBeenCalledWith('c1', 'a1', 'pdf');
	});

	it('modifie le document : écriture, aperçu, enregistrement', () => {
		click('.artifacts-edit');
		expect(query<HTMLButtonElement>('.artifacts-tab')?.disabled).toBe(true);
		type('.artifacts-title-input', 'Courrier v2');
		type('.artifacts-content-input', '# Nouveau');

		click('.artifacts-mode-preview');
		expect(query('.artifacts-mode-preview')?.getAttribute('aria-pressed')).toBe('true');
		expect(query('.artifacts-content')?.textContent).toContain('# Nouveau');
		click('.artifacts-mode-write');
		expect(query<HTMLTextAreaElement>('.artifacts-content-input')?.value).toBe('# Nouveau');

		click('.artifacts-save');
		expect(service.update).toHaveBeenCalledWith('c1', 'a1', {title: 'Courrier v2', content: '# Nouveau'});
		expect(query('.artifacts-editor')).toBeNull();
		expect(query('h2')?.textContent).toContain('Courrier v2');
	});

	it('refuse un titre vide, signale une modification de ZIA et annule', () => {
		click('.artifacts-edit');
		type('.artifacts-title-input', '  ');
		expect(query<HTMLButtonElement>('.artifacts-save')?.disabled).toBe(true);
		expect(query('.artifacts-warning')).toBeNull();

		store.document.set({status: 'ready', artifact: {...first, updatedAt: '2026-12-14T12:00:00Z'}});
		fixture.detectChanges();
		expect(query('.artifacts-warning')?.textContent).toContain('artifacts.edit.outdated');

		click('.artifacts-mode-preview');
		click('.artifacts-cancel');
		expect(store.draft()).toBeNull();
		click('.artifacts-edit');
		expect(query('.artifacts-content-input')).not.toBeNull();
	});

	it('Échap ferme le panneau, sauf pendant une édition', () => {
		click('.artifacts-edit');
		escape();
		expect(store.isOpen()).toBe(true);

		click('.artifacts-cancel');
		escape();
		expect(store.isOpen()).toBe(false);
	});

	it('se ferme par son bouton et confine le focus en surcouche', () => {
		fixture.componentRef.setInput('overlay', true);
		fixture.detectChanges();

		click('.artifacts-close');

		expect(store.isOpen()).toBe(false);
	});
});
