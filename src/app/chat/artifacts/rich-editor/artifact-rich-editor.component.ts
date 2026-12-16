import {
	ChangeDetectionStrategy,
	Component,
	DestroyRef,
	ElementRef,
	InjectionToken,
	afterNextRender,
	inject,
	input,
	output,
	signal,
	viewChild
} from '@angular/core';
import {MatIconButton} from '@angular/material/button';
import {MatIcon} from '@angular/material/icon';
import {MatTooltip} from '@angular/material/tooltip';
import {TranslatePipe, TranslateService} from '@ngx-translate/core';
import type {RichEditor, RichFormat} from './tiptap';

/** Chargement à la demande de TipTap (bundle séparé) ; remplaçable dans les tests. */
export const RICH_EDITOR_LOADER = new InjectionToken<() => Promise<typeof import('./tiptap')>>('RICH_EDITOR_LOADER', {
	providedIn: 'root',
	factory: () => () => import('./tiptap')
});

interface FormatButton {
	format: RichFormat;
	glyph: string;
	label: string;
}

/**
 * Édition mise en forme du Markdown d'un document (F4b2) : barre d'outils et éditeur TipTap, chargé à l'ouverture.
 * `content` est lu à la création ; chaque modification émet le Markdown complet. Si le chargement échoue,
 * `unavailable` permet au panneau de repasser au Markdown brut.
 */
@Component({
	selector: 'zco-artifact-rich-editor',
	templateUrl: './artifact-rich-editor.component.html',
	styleUrl: './artifact-rich-editor.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [MatIconButton, MatIcon, MatTooltip, TranslatePipe]
})
export class ArtifactRichEditorComponent {
	readonly content = input.required<string>();
	readonly contentChange = output<string>();
	readonly unavailable = output<void>();
	readonly ready = signal(false);
	readonly active = signal<ReadonlySet<RichFormat>>(new Set());
	readonly formats: FormatButton[] = [
		{format: 'bold', glyph: 'B', label: 'artifacts.format.bold'},
		{format: 'italic', glyph: 'I', label: 'artifacts.format.italic'},
		{format: 'heading', glyph: 'H', label: 'artifacts.format.heading'},
		{format: 'bulletList', glyph: '•', label: 'artifacts.format.bulletList'},
		{format: 'orderedList', glyph: '1.', label: 'artifacts.format.orderedList'}
	];
	protected editor?: RichEditor;
	private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');

	constructor() {
		const load = inject(RICH_EDITOR_LOADER);
		const translate = inject(TranslateService);
		const destroyRef = inject(DestroyRef);
		afterNextRender(() => {
			load().then(
				module => {
					if (destroyRef.destroyed) return;
					this.editor = module.createRichEditor(this.host().nativeElement, {
						content: this.content(),
						label: translate.instant('artifacts.edit.richContent') as string,
						changed: markdown => this.contentChange.emit(markdown),
						selectionChanged: () => this.active.set(this.editor?.active() ?? new Set())
					});
					this.ready.set(true);
				},
				() => {
					if (!destroyRef.destroyed) this.unavailable.emit();
				}
			);
		});
		destroyRef.onDestroy(() => this.editor?.destroy());
	}
}
