/**
 * Raccourci clavier du chat (F32) : une ou plusieurs combinaisons équivalentes. Une touche nommée (`ctrl`, `enter`…)
 * est traduite (`shortcuts.key.<nom>`) ; un caractère s'affiche tel quel.
 */
export interface KeyboardShortcut {
	combos: string[][];
	labelKey: string;
}

/** Liste unique des raccourcis, affichée par la page d'aide et par le dialogue des raccourcis (Ctrl+/). */
export const KEYBOARD_SHORTCUTS: KeyboardShortcut[] = [
	{combos: [['enter']], labelKey: 'shortcuts.send'},
	{combos: [['shift', 'enter']], labelKey: 'shortcuts.newline'},
	{combos: [['up'], ['down']], labelKey: 'shortcuts.history'},
	{combos: [['escape']], labelKey: 'shortcuts.escape'},
	{combos: [['shift', 'escape']], labelKey: 'shortcuts.focus'},
	{combos: [['ctrl', 'shift', 'O']], labelKey: 'shortcuts.newChat'},
	{combos: [['ctrl', 'shift', 'backspace']], labelKey: 'shortcuts.edit'},
	{combos: [['ctrl', '/']], labelKey: 'shortcuts.help'}
];
