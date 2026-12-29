import {ChangeDetectionStrategy, Component} from '@angular/core';
import {TranslatePipe} from '@ngx-translate/core';
import {KEYBOARD_SHORTCUTS} from './keyboard-shortcuts';

/** Liste des raccourcis clavier du chat (F32), avec la note pour Mac. */
@Component({
	selector: 'zco-keyboard-shortcuts',
	templateUrl: './keyboard-shortcuts.component.html',
	styleUrl: './keyboard-shortcuts.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [TranslatePipe]
})
export class KeyboardShortcutsComponent {
	protected readonly shortcuts = KEYBOARD_SHORTCUTS;

	protected isNamed(key: string): boolean {
		return key.length > 1;
	}
}
