import {Component, input} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {MatIcon} from '@angular/material/icon';
import {provideTranslateService} from '@ngx-translate/core';
import {ArtifactRichEditorComponent, RICH_EDITOR_LOADER} from './artifact-rich-editor.component';
import type {RichEditor, RichEditorOptions, RichFormat} from './tiptap';

@Component({selector: 'mat-icon', template: ''})
class MatIconStubComponent {
	readonly svgIcon = input<string>();
}

describe('ArtifactRichEditorComponent', () => {
	let fixture: ComponentFixture<ArtifactRichEditorComponent>;
	let editor: jest.Mocked<RichEditor>;
	let options: RichEditorOptions;
	let createRichEditor: jest.Mock;
	let load: jest.Mock;
	const element = (): HTMLElement => fixture.nativeElement;
	const button = (selector: string): HTMLButtonElement => element().querySelector(selector);

	const render = async (): Promise<void> => {
		TestBed.configureTestingModule({
			imports: [ArtifactRichEditorComponent],
			providers: [provideTranslateService(), {provide: RICH_EDITOR_LOADER, useValue: load}]
		});
		TestBed.overrideComponent(ArtifactRichEditorComponent, {remove: {imports: [MatIcon]}, add: {imports: [MatIconStubComponent]}});
		fixture = TestBed.createComponent(ArtifactRichEditorComponent);
		fixture.componentRef.setInput('content', '# Courrier');
		fixture.detectChanges();
		await fixture.whenStable();
		fixture.detectChanges();
	};

	beforeEach(() => {
		editor = {active: jest.fn(() => new Set<RichFormat>()), toggle: jest.fn(), undo: jest.fn(), redo: jest.fn(), destroy: jest.fn()};
		createRichEditor = jest.fn((_: HTMLElement, given: RichEditorOptions) => {
			options = given;
			return editor;
		});
		load = jest.fn(() => Promise.resolve({createRichEditor}));
	});

	it('charge l’éditeur sur le contenu initial et émet le Markdown modifié', async () => {
		await render();
		const changes: string[] = [];
		fixture.componentInstance.contentChange.subscribe(markdown => changes.push(markdown));

		expect(createRichEditor).toHaveBeenCalledWith(
			element().querySelector('.rich-host'),
			expect.objectContaining({content: '# Courrier', label: 'artifacts.edit.richContent'})
		);
		expect(element().querySelector('.rich-loading')).toBeNull();
		options.changed('# Courrier v2');
		expect(changes).toEqual(['# Courrier v2']);
	});

	it('pilote la mise en forme et reflète les formats actifs', async () => {
		await render();

		button('.rich-format-bold').click();
		button('.rich-undo').click();
		button('.rich-redo').click();
		expect(editor.toggle).toHaveBeenCalledWith('bold');
		expect(editor.undo).toHaveBeenCalled();
		expect(editor.redo).toHaveBeenCalled();

		editor.active.mockReturnValue(new Set<RichFormat>(['italic']));
		options.selectionChanged();
		fixture.detectChanges();
		expect(button('.rich-format-italic').getAttribute('aria-pressed')).toBe('true');
		expect(button('.rich-format-bold').getAttribute('aria-pressed')).toBe('false');
	});

	it('garde la sélection de l’éditeur au clic sur la barre d’outils', async () => {
		await render();
		const event = new MouseEvent('mousedown', {cancelable: true});

		button('.rich-format-bold').dispatchEvent(event);

		expect(event.defaultPrevented).toBe(true);
	});

	it('détruit l’éditeur avec le composant', async () => {
		await render();

		fixture.destroy();

		expect(editor.destroy).toHaveBeenCalled();
	});

	it('signale un chargement impossible, barre d’outils désactivée', async () => {
		load.mockReturnValue(Promise.reject(new Error('chunk')));
		let unavailable = false;
		TestBed.configureTestingModule({
			imports: [ArtifactRichEditorComponent],
			providers: [provideTranslateService(), {provide: RICH_EDITOR_LOADER, useValue: load}]
		});
		TestBed.overrideComponent(ArtifactRichEditorComponent, {remove: {imports: [MatIcon]}, add: {imports: [MatIconStubComponent]}});
		fixture = TestBed.createComponent(ArtifactRichEditorComponent);
		fixture.componentRef.setInput('content', '');
		fixture.componentInstance.unavailable.subscribe(() => (unavailable = true));
		fixture.detectChanges();
		await fixture.whenStable();
		fixture.detectChanges();

		expect(unavailable).toBe(true);
		expect(button('.rich-format-bold').disabled).toBe(true);
		expect(element().querySelector('.rich-loading')).not.toBeNull();
	});

	it('n’instancie rien si le composant est détruit pendant le chargement', async () => {
		let resolve: (module: unknown) => void;
		load.mockReturnValue(new Promise(done => (resolve = done)));
		TestBed.configureTestingModule({
			imports: [ArtifactRichEditorComponent],
			providers: [provideTranslateService(), {provide: RICH_EDITOR_LOADER, useValue: load}]
		});
		fixture = TestBed.createComponent(ArtifactRichEditorComponent);
		fixture.componentRef.setInput('content', '');
		fixture.detectChanges();
		await Promise.resolve();
		fixture.destroy();

		resolve({createRichEditor});
		await Promise.resolve();

		expect(createRichEditor).not.toHaveBeenCalled();
	});

	it('charge TipTap à la demande par défaut', async () => {
		const loader = TestBed.inject(RICH_EDITOR_LOADER);

		const module = await loader();

		expect(typeof module.createRichEditor).toBe('function');
	});
});
