import {ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, inject, signal, viewChild} from '@angular/core';
import {MatCard, MatCardContent, MatCardHeader, MatCardTitle} from '@angular/material/card';
import {MatIcon} from '@angular/material/icon';
import {TranslatePipe} from '@ngx-translate/core';
import {ChatHistoryComponent} from '../../shared/components/chat-history/chat-history.component';
import {ChatStore} from '../chat.store';
import {DossierOpenerComponent} from '../dossier/dossier-opener/dossier-opener.component';

/** Colonne gauche : historique des conversations, nouvelle conversation et ouverture d'un dossier. */
@Component({
	selector: 'zco-chat-sidebar',
	templateUrl: './chat-sidebar.component.html',
	styleUrl: './chat-sidebar.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [MatCard, MatCardHeader, MatCardTitle, MatCardContent, MatIcon, ChatHistoryComponent, DossierOpenerComponent, TranslatePipe]
})
export class ChatSidebarComponent {
	/** Saisie du NAVS dépliée sous « Nouvelle conversation ». */
	readonly openingDossier = signal(false);
	protected readonly store = inject(ChatStore);
	private readonly dossierToggle = viewChild<ElementRef<HTMLButtonElement>>('dossierToggle');
	private readonly injector = inject(Injector);

	/** Saisie refermée : le focus revient au bouton après une annulation (dossier ouvert : il va au chat ; focus parti ailleurs : il y reste). */
	closeOpener(reason: 'cancelled' | 'dismissed' | 'opened'): void {
		this.openingDossier.set(false);
		if (reason === 'cancelled') afterNextRender(() => this.dossierToggle()?.nativeElement.focus(), {injector: this.injector});
	}
}
