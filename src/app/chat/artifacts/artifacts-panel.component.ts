import {CdkTrapFocus} from '@angular/cdk/a11y';
import {
	ChangeDetectionStrategy,
	Component,
	ElementRef,
	HostListener,
	Injector,
	afterNextRender,
	computed,
	effect,
	inject,
	input,
	signal,
	viewChild
} from '@angular/core';
import {MatButton, MatIconButton} from '@angular/material/button';
import {MatIcon} from '@angular/material/icon';
import {MatTooltip} from '@angular/material/tooltip';
import {TranslatePipe} from '@ngx-translate/core';
import {MarkdownComponent} from 'ngx-markdown';
import {ArtifactsStore} from './artifacts.store';

/**
 * Panneau « Artefacts » (F4b) : documents de la conversation (onglets), aperçu Markdown, édition du Markdown brut
 * (avec aperçu) et export DOCX / PDF. Placé par la page de chat comme le panneau des sources ; en surcouche
 * (`overlay`), le focus reste dans le panneau.
 */
@Component({
	selector: 'zco-artifacts-panel',
	templateUrl: './artifacts-panel.component.html',
	styleUrl: './artifacts-panel.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [MarkdownComponent, MatButton, MatIconButton, MatIcon, MatTooltip, TranslatePipe],
	hostDirectives: [CdkTrapFocus],
	host: {
		role: 'complementary',
		'[attr.aria-labelledby]': '"artifacts-panel-title"'
	}
})
export class ArtifactsPanelComponent {
	readonly overlay = input(false);
	/** Édition : aperçu du brouillon plutôt que le Markdown brut. */
	readonly preview = signal(false);
	readonly artifact = computed(() => this.store.document()?.artifact);
	/** ZIA a modifié le document depuis le début de l'édition : enregistrer remplacera ses modifications. */
	readonly draftOutdated = computed(() => {
		const draft = this.store.draft();
		const artifact = this.artifact();
		return !!draft && !!artifact && artifact.updatedAt !== draft.base;
	});
	readonly canSave = computed(() => !!this.store.draft()?.title.trim() && !this.store.saving());
	protected readonly store = inject(ArtifactsStore);
	private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
	private readonly injector = inject(Injector);

	constructor() {
		const focusTrap = inject(CdkTrapFocus, {self: true});
		effect(() => (focusTrap.enabled = this.overlay()));
		effect(() => {
			if (this.store.selectedId()) {
				afterNextRender(() => this.heading()?.nativeElement.focus({preventScroll: true}), {injector: this.injector});
			}
		});
		effect(() => {
			if (!this.store.draft()) this.preview.set(false);
		});
	}

	/** Échap ferme le panneau, sauf pendant une édition (le brouillon n'est pas perdu). */
	@HostListener('keydown.escape', ['$event'])
	onEscape(event: Event): void {
		event.stopPropagation();
		if (!this.store.draft()) this.store.close();
	}

	edited(field: 'title' | 'content', event: Event): void {
		this.store.updateDraft({[field]: (event.target as HTMLInputElement | HTMLTextAreaElement).value});
	}
}
