import {ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked} from '@angular/core';
import {MatButton, MatIconButton} from '@angular/material/button';
import {MatIcon} from '@angular/material/icon';
import {MatTooltip} from '@angular/material/tooltip';
import {TranslatePipe, TranslateService} from '@ngx-translate/core';
import {Subscription, catchError, from, map, mergeMap, of} from 'rxjs';
import {Artifact, presentationSlides} from '../../../shared/model/artifact';
import {ArtifactsStore} from '../artifacts.store';

/** Aperçus chargés en parallèle (rendus par le backend). */
export const SLIDE_CONCURRENCY = 3;

/**
 * Visionneuse d'une présentation (F24b) dans le panneau « Artefacts » : aperçu PNG de la diapositive courante,
 * miniatures, navigation (boutons, flèches du clavier), notes de l'orateur et « Demander à ZIA » sur la diapositive.
 * Les aperçus sont chargés par `HttpClient` (jeton) puis affichés en URL `blob:` ; à chaque version, les anciens restent
 * affichés jusqu'à l'arrivée des nouveaux.
 */
@Component({
	selector: 'zco-presentation-viewer',
	templateUrl: './presentation-viewer.component.html',
	styleUrl: './presentation-viewer.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [MatButton, MatIconButton, MatIcon, MatTooltip, TranslatePipe],
	host: {
		'(keydown.arrowleft)': 'go(index() - 1)',
		'(keydown.arrowright)': 'go(index() + 1)'
	}
})
export class PresentationViewerComponent {
	readonly artifact = input.required<Artifact>();
	/** Question préparée sur la diapositive courante, à placer dans la saisie. */
	readonly asked = output<string>();
	readonly slides = computed(() => presentationSlides(this.artifact().content));
	readonly index = signal(0);
	readonly current = computed(() => this.slides()[this.index()]);
	/** Aperçu par indice : URL `blob:`, `null` en échec ; absent pendant le premier chargement. */
	readonly images = signal<ReadonlyMap<number, string | null>>(new Map());
	private readonly store = inject(ArtifactsStore);
	private readonly translate = inject(TranslateService);
	private loading?: Subscription;
	private shownId?: string;

	constructor() {
		effect(() => {
			const artifact = this.artifact();
			const count = this.slides().length;
			untracked(() => {
				if (artifact.id === this.shownId) {
					// Nouvelle version : diapositives retirées oubliées, position conservée.
					this.index.update(index => Math.max(0, Math.min(index, count - 1)));
					this.images.update(images => {
						const kept = new Map<number, string | null>();
						images.forEach((url, index) => (index < count ? kept.set(index, url) : revoke(url)));
						return kept;
					});
				} else {
					this.shownId = artifact.id;
					this.release();
					this.index.set(0);
				}
				this.load();
			});
		});
		inject(DestroyRef).onDestroy(() => this.release());
	}

	go(index: number): void {
		if (index >= 0 && index < this.slides().length) this.index.set(index);
	}

	/** Recharge les aperçus de la version affichée. */
	retry(): void {
		this.load();
	}

	askZia(): void {
		const slide = this.current();
		if (!slide) return;
		const prompt = this.translate.instant('artifacts.slides.ask.prompt', {
			number: this.index() + 1,
			slide: slide.title,
			title: this.artifact().title
		}) as string;
		this.asked.emit(`${prompt}\n\n`);
	}

	/** Diapositive courante d'abord, puis les autres dans l'ordre. */
	private load(): void {
		this.loading?.unsubscribe();
		const id = this.artifact().id;
		const count = this.slides().length;
		const first = this.index();
		const order = Array.from({length: count}, (_, index) => index).sort((a, b) => Number(b === first) - Number(a === first));
		this.loading = from(order)
			.pipe(
				mergeMap(
					index =>
						this.store.slide(id, index + 1).pipe(
							map(blob => ({index, url: URL.createObjectURL(blob)})),
							catchError(() => of({index, url: null}))
						),
					SLIDE_CONCURRENCY
				)
			)
			.subscribe(({index, url}) =>
				this.images.update(images => {
					revoke(images.get(index));
					return new Map(images).set(index, url);
				})
			);
	}

	private release(): void {
		this.loading?.unsubscribe();
		this.images().forEach(url => revoke(url));
		this.images.set(new Map());
	}
}

function revoke(url: string | null | undefined): void {
	if (url) URL.revokeObjectURL(url);
}
