import {Component, input, output} from '@angular/core';
import {By} from '@angular/platform-browser';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {MatIcon} from '@angular/material/icon';
import {provideTranslateService} from '@ngx-translate/core';
import {MarkdownComponent} from 'ngx-markdown';
import {Subject, of} from 'rxjs';
import {Artifact} from '../../shared/model/artifact';
import {ArtifactService} from '../../shared/services/artifact.service';
import * as fileDownload from '../../shared/utils/file-download.utils';
import {ASK_PASSAGE_MAX_LENGTH, ArtifactsPanelComponent} from './artifacts-panel.component';
import {ArtifactsStore} from './artifacts.store';
import {PresentationViewerComponent} from './presentation-viewer/presentation-viewer.component';
import {ArtifactRichEditorComponent} from './rich-editor/artifact-rich-editor.component';

@Component({selector: 'markdown', template: '{{ data() }}'})
class MarkdownStubComponent {
	readonly data = input<string>();
}

@Component({selector: 'mat-icon', template: ''})
class MatIconStubComponent {
	readonly svgIcon = input<string>();
}

@Component({selector: 'zco-artifact-rich-editor', template: ''})
class RichEditorStubComponent {
	readonly content = input<string>();
	readonly contentChange = output<string>();
	readonly unavailable = output<void>();
}

@Component({selector: 'zco-presentation-viewer', template: ''})
class PresentationViewerStubComponent {
	readonly artifact = input<Artifact>();
	readonly asked = output<string>();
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
	const richEditor = (): RichEditorStubComponent =>
		fixture.debugElement.query(By.directive(RichEditorStubComponent)).componentInstance as RichEditorStubComponent;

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
			remove: {imports: [ArtifactRichEditorComponent, MarkdownComponent, MatIcon, PresentationViewerComponent]},
			add: {imports: [RichEditorStubComponent, MarkdownStubComponent, MatIconStubComponent, PresentationViewerStubComponent]}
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

	it('affiche une présentation dans la visionneuse, exportable en PowerPoint seulement', () => {
		jest.spyOn(fileDownload, 'downloadBlob').mockImplementation(() => undefined);
		const deck = anArtifact({type: 'presentation', title: 'Deck', content: '{"slides":[{"title":"Deck"}]}'});
		const asked: string[] = [];
		fixture.componentInstance.asked.subscribe(prompt => asked.push(prompt));
		store.document.set({status: 'ready', artifact: deck});
		fixture.detectChanges();

		const viewer = fixture.debugElement.query(By.directive(PresentationViewerStubComponent)).componentInstance as PresentationViewerStubComponent;
		expect(viewer.artifact()).toBe(deck);
		expect(query('.artifacts-content')).toBeNull();
		expect(query('.artifacts-edit')).toBeNull();
		expect(query('.artifacts-export-docx')).toBeNull();
		click('.artifacts-export-pptx');
		expect(service.export).toHaveBeenCalledWith('c1', 'a1', 'pptx');
		viewer.asked.emit('Diapositive 1');
		expect(asked).toEqual(['Diapositive 1']);
	});

	it('modifie le document : mise en forme, Markdown, enregistrement', () => {
		click('.artifacts-edit');
		expect(query<HTMLButtonElement>('.artifacts-tab')?.disabled).toBe(true);
		expect(query('.artifacts-mode-rich')?.getAttribute('aria-pressed')).toBe('true');
		expect(richEditor().content()).toBe('# Courrier');
		type('.artifacts-title-input', 'Courrier v2');
		richEditor().contentChange.emit('# Mis en forme');
		fixture.detectChanges();

		click('.artifacts-mode-markdown');
		expect(query('.artifacts-mode-markdown')?.getAttribute('aria-pressed')).toBe('true');
		expect(query<HTMLTextAreaElement>('.artifacts-content-input')?.value).toBe('# Mis en forme');
		type('.artifacts-content-input', '# Nouveau');
		click('.artifacts-mode-rich');
		expect(richEditor().content()).toBe('# Nouveau');

		click('.artifacts-save');
		expect(service.update).toHaveBeenCalledWith('c1', 'a1', {title: 'Courrier v2', content: '# Nouveau'});
		expect(query('.artifacts-editor')).toBeNull();
		expect(query('h2')?.textContent).toContain('Courrier v2');
	});

	it('repasse au Markdown brut si l’éditeur de mise en forme ne se charge pas', () => {
		click('.artifacts-edit');

		richEditor().unavailable.emit();
		fixture.detectChanges();

		expect(query('.artifacts-content-input')).not.toBeNull();
		expect(query<HTMLButtonElement>('.artifacts-mode-rich')?.disabled).toBe(true);
		expect(query('.artifacts-warning')?.textContent).toContain('artifacts.edit.richUnavailable');
		click('.artifacts-cancel');
		click('.artifacts-edit');
		expect(query('.artifacts-content-input')).not.toBeNull();
	});

	it('refuse un titre vide, signale une modification de ZIA et annule', () => {
		click('.artifacts-edit');
		type('.artifacts-title-input', '  ');
		expect(query<HTMLButtonElement>('.artifacts-save')?.disabled).toBe(true);
		expect(query('.artifacts-warning')).toBeNull();

		store.document.set({status: 'ready', artifact: {...first, updatedAt: '2026-12-14T12:00:00Z'}});
		fixture.detectChanges();
		expect(query('.artifacts-warning')?.textContent).toContain('artifacts.edit.outdated');

		click('.artifacts-mode-markdown');
		click('.artifacts-cancel');
		expect(store.draft()).toBeNull();
		click('.artifacts-edit');
		expect(query('zco-artifact-rich-editor')).not.toBeNull();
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

	it('propose le retour au contenu, sauf pendant une édition', () => {
		const back = jest.fn();
		fixture.componentInstance.back.subscribe(back);
		expect(query('.artifacts-back')).toBeNull();

		fixture.componentRef.setInput('canGoBack', true);
		fixture.detectChanges();
		click('.artifacts-back');
		expect(back).toHaveBeenCalledTimes(1);

		click('.artifacts-edit');
		expect(query<HTMLButtonElement>('.artifacts-back')?.disabled).toBe(true);
	});

	describe('Demander à ZIA', () => {
		let asked: string[];
		let rangeRect: typeof Range.prototype.getBoundingClientRect;
		const select = (node: Node, start = 0, end = node.textContent.length): void => {
			const range = document.createRange();
			range.setStart(node, start);
			range.setEnd(node, end);
			document.getSelection().removeAllRanges();
			document.getSelection().addRange(range);
			document.dispatchEvent(new Event('selectionchange'));
			fixture.detectChanges();
		};
		const contentText = (): Node => query('.artifacts-content').firstChild;

		beforeEach(() => {
			asked = [];
			fixture.componentInstance.asked.subscribe(prompt => asked.push(prompt));
			rangeRect = Range.prototype.getBoundingClientRect;
			Range.prototype.getBoundingClientRect = jest.fn(() => ({bottom: 60, left: 30}) as DOMRect);
			jest.spyOn(query('.artifacts-body'), 'getBoundingClientRect').mockReturnValue({top: 10, left: 10} as DOMRect);
			jest.spyOn(query('.artifacts-body'), 'clientWidth', 'get').mockReturnValue(300);
		});

		afterEach(() => {
			document.getSelection().removeAllRanges();
			Range.prototype.getBoundingClientRect = rangeRect;
		});

		it('propose la bulle sous un passage sélectionné et cite celui-ci dans la question', () => {
			select(contentText(), 2);
			const bubble = query<HTMLButtonElement>('.artifacts-ask');
			expect(bubble.style.top).toBe('54px');
			expect(bubble.style.left).toBe('20px');
			expect(bubble.style.right).toBe('');
			const mousedown = new MouseEvent('mousedown', {cancelable: true});
			bubble.dispatchEvent(mousedown);
			expect(mousedown.defaultPrevented).toBe(true);

			click('.artifacts-ask');

			expect(asked).toEqual(['artifacts.ask.prompt\n> Courrier\n\n']);
			expect(document.getSelection().isCollapsed).toBe(true);
			expect(query('.artifacts-ask')).toBeNull();
		});

		it('aligne la bulle sur la fin d’un passage situé à droite, sans déborder du panneau', () => {
			Range.prototype.getBoundingClientRect = jest.fn(() => ({bottom: 60, left: 250, right: 280}) as DOMRect);

			select(contentText(), 2);

			const bubble = query<HTMLButtonElement>('.artifacts-ask');
			expect(bubble.style.left).toBe('');
			expect(bubble.style.right).toBe('30px');
		});

		it('cite chaque ligne et tronque un long passage', () => {
			const long = `${'a'.repeat(ASK_PASSAGE_MAX_LENGTH)}b`;
			store.document.set({status: 'ready', artifact: {...first, content: `Ligne 1\n\nLigne 2\n${long}`}});
			fixture.detectChanges();

			select(contentText());
			click('.artifacts-ask');

			expect(asked[0]).toMatch(/^artifacts\.ask\.prompt\n> Ligne 1\n>\n> Ligne 2\n> a+ \[…\]\n\n$/);
			expect(asked[0]).not.toContain('b');
		});

		it('ignore une sélection vide, hors du document ou pendant une édition', () => {
			select(contentText(), 1, 1);
			expect(query('.artifacts-ask')).toBeNull();

			select(query('h2').firstChild);
			expect(query('.artifacts-ask')).toBeNull();

			select(contentText());
			expect(query('.artifacts-ask')).not.toBeNull();
			click('.artifacts-edit');
			document.dispatchEvent(new Event('selectionchange'));
			fixture.detectChanges();
			expect(fixture.componentInstance.selection()).toBeNull();
		});

		it('n’émet rien sans passage sélectionné', () => {
			fixture.componentInstance.askZia();

			expect(asked).toEqual([]);
		});
	});
});
