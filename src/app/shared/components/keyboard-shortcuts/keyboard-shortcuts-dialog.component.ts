import {ChangeDetectionStrategy, Component} from '@angular/core';
import {MatButton} from '@angular/material/button';
import {MatDialogActions, MatDialogClose, MatDialogContent, MatDialogTitle} from '@angular/material/dialog';
import {TranslatePipe} from '@ngx-translate/core';
import {ObButtonDirective} from '@oblique/oblique';
import {KeyboardShortcutsComponent} from './keyboard-shortcuts.component';

/** Dialogue des raccourcis clavier, ouvert par Ctrl+/ depuis le chat (F32). */
@Component({
	selector: 'zco-keyboard-shortcuts-dialog',
	templateUrl: './keyboard-shortcuts-dialog.component.html',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [MatDialogTitle, MatDialogContent, MatDialogActions, MatDialogClose, MatButton, ObButtonDirective, KeyboardShortcutsComponent, TranslatePipe]
})
export class KeyboardShortcutsDialogComponent {}
