import {ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked} from '@angular/core';
import {MatButton, MatIconButton} from '@angular/material/button';
import {MatIcon} from '@angular/material/icon';
import {MatTooltip} from '@angular/material/tooltip';
import {TranslatePipe, TranslateService} from '@ngx-translate/core';
import {Subscription, catchError, map, of} from 'rxjs';
import {Artifact, presentationSlides} from '../../../shared/model/artifact';
import {ArtifactsStore} from '../artifacts.store';

/** Aperçus chargés en parallèle (rendus par le backend) ; la diapositive choisie passe devant. */
export const SLIDE_CONCURRENCY = 3;

/**
 * Visionneuse d'une présentation (F24b) dans le panneau « Artefacts » : aperçu PNG de la diapositive courante,
 * miniatures, navigation (boutons, flèches du clavier), notes de l'orateur et « Demander à ZIA » sur la diapositive.
 * Les aperçus sont chargés par `HttpClient` (jeton) puis affichés en URL `blob:`, la diapositive courante d'abord ; à
 * chaque version, les anciens restent affichés jusqu'à l'arrivée des nouveaux.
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
	/** Aperçus à charger, dans l'ordre, et requêtes en cours par indice. */
	private queue: number[] = [];
	private readonly inFlight = new Map<number, Subscription>();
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
		if (index < 0 || index >= this.slides().length) return;
		this.index.set(index);
		// Aperçu choisi pas encore demandé : sans attendre une place libre.
		if (this.queue.includes(index)) this.fetch(index);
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

	private load(): void {
		this.cancel();
		this.queue = Array.from({length: this.slides().length}, (_, index) => index);
		this.fill();
	}

	/** Diapositive courante d'abord, puis les autres dans l'ordre. */
	private fill(): void {
		while (this.inFlight.size < SLIDE_CONCURRENCY && this.queue.length) {
			this.fetch(this.queue.includes(this.index()) ? this.index() : this.queue[0]);
		}
	}

	private fetch(index: number): void {
		this.queue = this.queue.filter(queued => queued !== index);
		let done = false;
		const request = this.store
			.slide(this.artifact().id, index + 1)
			.pipe(
				map(blob => URL.createObjectURL(blob)),
				catchError(() => of(null))
			)
			.subscribe({
				next: url =>
					this.images.update(images => {
						revoke(images.get(index));
						return new Map(images).set(index, url);
					}),
				complete: () => {
					done = true;
					this.inFlight.delete(index);
					this.fill();
				}
			});
		if (!done) this.inFlight.set(index, request);
	}

	private cancel(): void {
		this.inFlight.forEach(request => request.unsubscribe());
		this.inFlight.clear();
		this.queue = [];
	}

	private release(): void {
		this.cancel();
		this.images().forEach(url => revoke(url));
		this.images.set(new Map());
	}
}

function revoke(url: string | null | undefined): void {
	if (url) URL.revokeObjectURL(url);
}
