import {ChainedCommands, Editor} from '@tiptap/core';
import {Image} from '@tiptap/extension-image';
import {TableKit} from '@tiptap/extension-table';
import {Markdown} from '@tiptap/markdown';
import {StarterKit} from '@tiptap/starter-kit';

/** Mise en forme proposée par la barre d'outils (toutes exprimables en Markdown). */
export type RichFormat = 'bold' | 'italic' | 'heading' | 'bulletList' | 'orderedList';

export interface RichEditor {
	/** Formats actifs à la position du curseur. */
	active: () => Set<RichFormat>;
	toggle: (format: RichFormat) => void;
	undo: () => void;
	redo: () => void;
	destroy: () => void;
}

export interface RichEditorOptions {
	content: string;
	label: string;
	changed: (markdown: string) => void;
	selectionChanged: () => void;
}

const FORMATS: Record<RichFormat, {active: [string, Record<string, unknown>?]; toggle: (chain: ChainedCommands) => ChainedCommands}> = {
	bold: {active: ['bold'], toggle: chain => chain.toggleBold()},
	italic: {active: ['italic'], toggle: chain => chain.toggleItalic()},
	heading: {active: ['heading', {level: 2}], toggle: chain => chain.toggleHeading({level: 2})},
	bulletList: {active: ['bulletList'], toggle: chain => chain.toggleBulletList()},
	orderedList: {active: ['orderedList'], toggle: chain => chain.toggleOrderedList()}
};

/**
 * Éditeur TipTap sur `element`, alimenté et relu en Markdown (seul format du document côté backend). Module chargé
 * à la demande (`import()`), hors du bundle initial. Pas de souligné : il n'existe pas en Markdown. Les images
 * sont prises en charge pour ne pas perdre celles saisies en Markdown brut.
 */
export function createRichEditor(element: HTMLElement, options: RichEditorOptions): RichEditor {
	const editor = new Editor({
		element,
		extensions: [StarterKit.configure({underline: false, link: {openOnClick: false}}), Image.configure({inline: true}), TableKit, Markdown],
		content: options.content,
		contentType: 'markdown',
		editorProps: {attributes: {role: 'textbox', 'aria-multiline': 'true', 'aria-label': options.label, spellcheck: 'true'}},
		onUpdate: () => options.changed(editor.getMarkdown()),
		onTransaction: () => options.selectionChanged()
	});
	const run = (command: (chain: ChainedCommands) => ChainedCommands): void => {
		command(editor.chain().focus()).run();
	};
	return {
		active: () => new Set((Object.keys(FORMATS) as RichFormat[]).filter(format => editor.isActive(...FORMATS[format].active))),
		toggle: format => run(FORMATS[format].toggle),
		undo: () => run(chain => chain.undo()),
		redo: () => run(chain => chain.redo()),
		destroy: () => editor.destroy()
	};
}
