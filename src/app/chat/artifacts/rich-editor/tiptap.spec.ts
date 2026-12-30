import {RichEditor, createRichEditor} from './tiptap';

describe('createRichEditor', () => {
	const DOCUMENT = [
		'# Courrier de refus',
		'',
		'Votre demande du **12 décembre** est *refusée* selon l’[art. 28 LAI](https://www.fedlex.admin.ch/).',
		'',
		'- premier motif',
		'- second motif',
		'',
		'1. étape un',
		'2. étape deux',
		'',
		'> Citation de la décision.',
		'',
		'Logo : ![logo](https://example.com/logo.png)',
		'',
		'| Période | Montant |',
		'| --- | --- |',
		'| 2026 | 1200 CHF |'
	].join('\n');

	let element: HTMLElement;
	let changed: jest.Mock;
	let selectionChanged: jest.Mock;
	let editor: RichEditor;
	const create = (content: string): RichEditor => createRichEditor(element, {content, label: 'Contenu', changed, selectionChanged});
	const markdown = (): string => (changed.mock.lastCall?.[0] as string).trimEnd();

	beforeEach(() => {
		element = document.body.appendChild(document.createElement('div'));
		changed = jest.fn();
		selectionChanged = jest.fn();
	});

	afterEach(() => {
		editor.destroy();
		element.remove();
	});

	it('restitue le Markdown du document : titres, emphase, liens, listes, citation, image et tableau', () => {
		editor = create(DOCUMENT);
		expect(element.querySelector('[role="textbox"]')?.getAttribute('aria-label')).toBe('Contenu');

		editor.toggle('heading');
		editor.undo();

		for (const fragment of [
			'# Courrier de refus',
			'**12 décembre**',
			'*refusée*',
			'[art. 28 LAI](https://www.fedlex.admin.ch/)',
			'- premier motif\n- second motif',
			'1. étape un\n2. étape deux',
			'> Citation de la décision.',
			'Logo : ![logo](https://example.com/logo.png)',
			'| 2026'
		]) {
			expect(markdown()).toContain(fragment);
		}
	});

	it('applique et signale les titres et les listes, avec annuler / rétablir', () => {
		editor = create('Motifs');

		editor.toggle('heading');
		expect(markdown()).toBe('## Motifs');
		expect(editor.active()).toEqual(new Set(['heading']));
		editor.undo();
		expect(markdown()).toBe('Motifs');
		editor.redo();
		expect(markdown()).toBe('## Motifs');

		editor.toggle('heading');
		editor.toggle('bulletList');
		expect(markdown()).toBe('- Motifs');
		expect(editor.active().has('bulletList')).toBe(true);
		editor.toggle('orderedList');
		expect(markdown()).toBe('1. Motifs');
		expect(selectionChanged).toHaveBeenCalled();
	});

	it('active le gras et l’italique pour la saisie suivante', () => {
		editor = create('texte');

		editor.toggle('bold');
		editor.toggle('italic');

		expect(editor.active()).toEqual(new Set(['bold', 'italic']));
	});
});
