import {TestBed} from '@angular/core/testing';
import {provideTranslateService} from '@ngx-translate/core';
import {KEYBOARD_SHORTCUTS} from './keyboard-shortcuts';
import {KeyboardShortcutsComponent} from './keyboard-shortcuts.component';
import {KeyboardShortcutsDialogComponent} from './keyboard-shortcuts-dialog.component';

describe('KeyboardShortcutsComponent', () => {
	beforeEach(() => TestBed.configureTestingModule({providers: [provideTranslateService()]}));

	it('liste chaque raccourci : touches nommées traduites, caractères tels quels, combinaisons équivalentes séparées', () => {
		const fixture = TestBed.createComponent(KeyboardShortcutsComponent);
		fixture.detectChanges();
		const el: HTMLElement = fixture.nativeElement;
		const rows = Array.from(el.querySelectorAll('.shortcut'));
		const keys = (row: Element): string[] => Array.from(row.querySelectorAll('kbd')).map(kbd => kbd.textContent.trim());

		expect(rows).toHaveLength(KEYBOARD_SHORTCUTS.length);
		const history = rows[KEYBOARD_SHORTCUTS.findIndex(s => s.labelKey === 'shortcuts.history')];
		expect(keys(history)).toEqual(['shortcuts.key.up', 'shortcuts.key.down']);
		expect(history.querySelector('.shortcut-keys').textContent).toContain('/');
		const newChat = rows[KEYBOARD_SHORTCUTS.findIndex(s => s.labelKey === 'shortcuts.newChat')];
		expect(keys(newChat)).toEqual(['shortcuts.key.ctrl', 'shortcuts.key.shift', 'O']);
		expect(newChat.querySelector('dd').textContent).toBe('shortcuts.newChat');
		expect(el.querySelector('.shortcuts-note').textContent).toBe('shortcuts.mac');
	});

	it('s’affiche dans le dialogue des raccourcis', () => {
		const fixture = TestBed.createComponent(KeyboardShortcutsDialogComponent);
		fixture.detectChanges();
		const el: HTMLElement = fixture.nativeElement;

		expect(el.querySelector('h2').textContent).toBe('shortcuts.title');
		expect(el.querySelectorAll('.shortcut')).toHaveLength(KEYBOARD_SHORTCUTS.length);
	});
});
