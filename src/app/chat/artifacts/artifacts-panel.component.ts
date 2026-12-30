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
	output,
	signal,
	viewChild
} from '@angular/core';
import {MatButton, MatIconButton} from '@angular/material/button';
import {MatIcon} from '@angular/material/icon';
import {MatTooltip} from '@angular/material/tooltip';
import {TranslatePipe, TranslateService} from '@ngx-translate/core';
import {MarkdownComponent} from 'ngx-markdown';
import {PRESENTATION} from '../../shared/model/artifact';
import {ArtifactsStore} from './artifacts.store';
import {PresentationViewerComponent} from './presentation-viewer/presentation-viewer.component';
import {ArtifactRichEditorComponent} from './rich-editor/artifact-rich-editor.component';

/** Longueur maximale du passage cité dans la question (le modèle relit le document avec `read_document`). */
export const ASK_PASSAGE_MAX_LENGTH = 1000;

/** Passage sélectionné dans le document ; position de la bulle « Demander à ZIA » dans le corps du panneau. */
interface PassageSelection {
	text: string;
	top: number;
	/** Bulle alignée sur le début du passage, ou sur sa fin s'il commence dans la moitié droite (pas de débordement). */
	left: number | null;
	right: number | null;
}

/**
 * Panneau « Artefacts » (F4b) : documents de la conversation (onglets), aperçu Markdown, export DOCX / PDF et édition,
 * mise en forme (TipTap, chargé à la demande) ou en Markdown brut. Un passage sélectionné peut être cité dans la
 * question (`asked`, « Demander à ZIA »). Une présentation (F24b) s'affiche dans la visionneuse de diapositives, avec
 * export PowerPoint ; ZIA seul la modifie. Placé par la page de chat comme le panneau des sources ; en surcouche
 * (`overlay`), le focus reste dans le panneau.
 */
@Component({
	selector: 'zco-artifacts-panel',
	templateUrl: './artifacts-panel.component.html',
	styleUrl: './artifacts-panel.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [ArtifactRichEditorComponent, MarkdownComponent, MatButton, MatIconButton, MatIcon, MatTooltip, PresentationViewerComponent, TranslatePipe],
	hostDirectives: [CdkTrapFocus],
	host: {
		role: 'complementary',
		'[attr.aria-labelledby]': '"artifacts-panel-title"'
	}
})
export class ArtifactsPanelComponent {
	readonly overlay = input(false);
	/** Bouton « Retour » (à la liste du contenu), émis par `back` ; désactivé pendant une édition. */
	readonly canGoBack = input(false);
	readonly back = output<void>();
	/** Question préparée sur un passage du document (« Demander à ZIA »), à placer dans la saisie. */
	readonly asked = output<string>();
	/** Édition : mise en forme (TipTap) ou Markdown brut. */
	readonly mode = signal<'rich' | 'markdown'>('rich');
	/** L'éditeur de mise en forme n'a pas pu être chargé : Markdown brut seulement. */
	readonly richUnavailable = signal(false);
	readonly selection = signal<PassageSelection | null>(null);
	readonly artifact = computed(() => this.store.document()?.artifact);
	readonly isPresentation = computed(() => this.artifact()?.type === PRESENTATION);
	/** ZIA a modifié le document depuis le début de l'édition : enregistrer remplacera ses modifications. */
	readonly draftOutdated = computed(() => {
		const draft = this.store.draft();
		const artifact = this.artifact();
		return !!draft && !!artifact && artifact.updatedAt !== draft.base;
	});
	readonly canSave = computed(() => !!this.store.draft()?.title.trim() && !this.store.saving());
	protected readonly store = inject(ArtifactsStore);
	private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
	private readonly body = viewChild<ElementRef<HTMLElement>>('body');
	private readonly content = viewChild('content', {read: ElementRef<HTMLElement>});
	private readonly translate = inject(TranslateService);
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
			if (!this.store.draft()) this.mode.set(this.richUnavailable() ? 'markdown' : 'rich');
		});
		// Autre document, autre version ou édition : la sélection ne vaut plus.
		effect(() => {
			this.store.document();
			this.store.draft();
			this.selection.set(null);
		});
	}

	/** Échap ferme le panneau, sauf pendant une édition (le brouillon n'est pas perdu). */
	@HostListener('keydown.escape', ['$event'])
	onEscape(event: Event): void {
		event.stopPropagation();
		if (!this.store.draft()) this.store.close();
	}

	/** Sélection dans le document affiché (hors édition) : la bulle « Demander à ZIA » apparaît sous le passage. */
	@HostListener('document:selectionchange')
	onSelectionChange(): void {
		const selection = document.getSelection();
		const content = this.content()?.nativeElement;
		const body = this.body()?.nativeElement;
		const text = selection?.isCollapsed === false ? selection.toString().trim() : '';
		if (!text || !content || !body || !content.contains(selection.anchorNode) || !content.contains(selection.focusNode)) {
			if (this.selection()) this.selection.set(null);
			return;
		}
		const passage = selection.getRangeAt(0).getBoundingClientRect();
		const origin = body.getBoundingClientRect();
		const top = passage.bottom - origin.top + body.scrollTop + 4;
		const left = passage.left - origin.left;
		const atEnd = left > body.clientWidth / 2;
		this.selection.set({text, top, left: atEnd ? null : Math.max(0, left), right: atEnd ? Math.max(0, origin.left + body.clientWidth - passage.right) : null});
	}

	/** Cite le passage sélectionné dans la question, à compléter par l'utilisateur. */
	askZia(): void {
		const selection = this.selection();
		const title = this.artifact()?.title;
		if (!selection || !title) return;
		const passage = selection.text.length > ASK_PASSAGE_MAX_LENGTH ? `${selection.text.slice(0, ASK_PASSAGE_MAX_LENGTH).trimEnd()} […]` : selection.text;
		const quote = passage
			.split(/\r?\n/)
			.map(line => `> ${line}`.trimEnd())
			.join('\n');
		this.asked.emit(`${this.translate.instant('artifacts.ask.prompt', {title}) as string}\n${quote}\n\n`);
		document.getSelection()?.removeAllRanges();
		this.selection.set(null);
	}

	/** TipTap n'a pas pu être chargé : l'édition continue en Markdown brut. */
	richFailed(): void {
		this.richUnavailable.set(true);
		this.mode.set('markdown');
	}

	edited(field: 'title' | 'content', event: Event): void {
		this.store.updateDraft({[field]: (event.target as HTMLInputElement | HTMLTextAreaElement).value});
	}
}
