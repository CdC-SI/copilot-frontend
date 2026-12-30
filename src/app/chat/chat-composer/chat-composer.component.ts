import {ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, viewChild} from '@angular/core';
import {takeUntilDestroyed, toSignal} from '@angular/core/rxjs-interop';
import {FormsModule, ReactiveFormsModule} from '@angular/forms';
import {MatIconButton} from '@angular/material/button';
import {MatIcon} from '@angular/material/icon';
import {MatTooltip} from '@angular/material/tooltip';
import {TranslatePipe} from '@ngx-translate/core';
import {ObButtonDirective, ObIconButtonDirective} from '@oblique/oblique';
import {ActionSuggestionsComponent} from '../../shared/components/action-suggestions/action-suggestions.component';
import {AutocompleteInputComponent, HistoryDirection} from '../../shared/components/autocomplete-input/autocomplete-input.component';
import {DynamicFormComponent} from '../../shared/components/dynamic-form/dynamic-form.component';
import {findNavs} from '../../shared/utils/navs';
import {AutocompleteType} from '../services';
import {ChatStore} from '../chat.store';
import {DossierStore} from '../dossier/dossier.store';
import {ContentPanelStore} from '../content-panel/content-panel.store';
import {ChatAttachmentsComponent} from './chat-attachments/chat-attachments.component';

/**
 * Zone de saisie : formulaire dynamique, suggestions, question (FAQ, commandes), Stop, pièces jointes et avertissement IA.
 * Hors mode Dossier, un NAVS valide dans la question propose d'épingler son dossier à la conversation.
 */
@Component({
	selector: 'zco-chat-composer',
	templateUrl: './chat-composer.component.html',
	styleUrl: './chat-composer.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [
		DynamicFormComponent,
		ActionSuggestionsComponent,
		FormsModule,
		ReactiveFormsModule,
		AutocompleteInputComponent,
		MatIconButton,
		ObIconButtonDirective,
		ObButtonDirective,
		MatTooltip,
		MatIcon,
		ChatAttachmentsComponent,
		TranslatePipe
	]
})
export class ChatComposerComponent {
	protected readonly store = inject(ChatStore);
	protected readonly dossier = inject(DossierStore);
	/** Contenu de la conversation (documents, pièces jointes envoyées, F31) : raccourci d'ouverture du panneau. */
	protected readonly content = inject(ContentPanelStore, {optional: true});
	/** NAVS détecté dans la question, hors mode Dossier et formulaire dynamique, pour un utilisateur inscrit. */
	protected readonly detectedNavs = computed(() => {
		const question: unknown = this.question();
		return this.store.canUseDossiers() && !this.dossier.active() && !this.store.activeForm() && typeof question === 'string' ? findNavs(question) : null;
	});
	private readonly question = toSignal(this.store.searchCtrl.valueChanges, {initialValue: this.store.searchCtrl.value});
	private readonly input = viewChild(AutocompleteInputComponent);
	private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
	private readonly injector = inject(Injector);
	private readonly destroyRef = inject(DestroyRef);
	private wasGenerating = false;

	constructor() {
		afterNextRender(() => this.focusInput());
		this.store.focusRequests.pipe(takeUntilDestroyed()).subscribe(() => this.focusInput());
		// Fin de la réponse : la saisie, réactivée, reprend le focus.
		effect(() => {
			const generating = this.store.isGenerating();
			if (this.wasGenerating && !generating) this.focusInput();
			this.wasGenerating = generating;
		});
	}

	readonly searchOptionLabelFn = (option: AutocompleteType): string => this.store.optionLabel(option);

	/** Pas d'envoi pendant l'ouverture d'un dossier : la question irait dans une autre conversation que le dossier. */
	protected send(): void {
		if (!this.dossier.opening()) this.store.send();
	}

	/** ↑ / ↓ : la flèche ne déplace pas le curseur quand une question est rappelée. */
	protected recall({direction, atEdge, event}: {direction: HistoryDirection; atEdge: boolean; event: KeyboardEvent}): void {
		if (this.store.recallQuestion(direction, atEdge)) event.preventDefault();
	}

	/** Dossier épinglé : la puce disparaît, le focus revient à la question (affichée une fois le mode Dossier rendu), page toujours ouverte. */
	protected attach(navs: string): void {
		this.dossier.attach(navs, () => {
			if (!this.destroyRef.destroyed) afterNextRender(() => this.focusInput(), {injector: this.injector});
		});
	}

	/**
	 * Donne le focus à la saisie (au premier champ du formulaire qui la remplace), sauf si l'utilisateur est en train
	 * d'écrire dans un autre champ.
	 */
	private focusInput(): void {
		setTimeout(() => {
			const active = document.activeElement;
			if (active instanceof HTMLElement && active.matches('input, textarea, select, [contenteditable="true"]')) return;
			const input = this.input();
			if (input) input.focus();
			else this.host.nativeElement.querySelector<HTMLElement>('zco-dynamic-form :is(input, textarea, select)')?.focus();
		});
	}
}
