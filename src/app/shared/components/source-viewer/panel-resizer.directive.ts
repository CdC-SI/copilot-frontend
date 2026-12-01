import {Directive, ElementRef, afterNextRender, inject, input, model, signal} from '@angular/core';

/** Largeur minimale du panneau et du fil de discussion qu'il côtoie (px). */
export const PANEL_MIN_WIDTH = 320;
export const THREAD_MIN_WIDTH = 400;
/** Pas d'un appui sur une flèche du clavier (px). */
const KEY_STEP = 32;

/**
 * Poignée de redimensionnement d'un panneau ancré à droite de `container` (séparateur ARIA focalisable) : glisser,
 * flèches gauche / droite, Début / Fin pour les bornes, double-clic pour revenir à la largeur par défaut (`null`).
 * La largeur est bornée pour laisser au moins `THREAD_MIN_WIDTH` au contenu situé à gauche.
 */
@Directive({
	selector: '[zcoPanelResizer]',
	host: {
		role: 'separator',
		tabindex: '0',
		'aria-orientation': 'vertical',
		'[attr.aria-valuemin]': 'minWidth',
		'[attr.aria-valuemax]': 'maxWidth()',
		'[attr.aria-valuenow]': 'valueNow()',
		'[class.resizing]': 'resizing()',
		'(pointerdown)': 'onPointerDown($event)',
		'(pointermove)': 'onPointerMove($event)',
		'(pointerup)': 'onPointerUp($event)',
		'(pointercancel)': 'onPointerUp($event)',
		'(keydown)': 'onKeydown($event)',
		'(dblclick)': 'width.set(null)'
	}
})
export class PanelResizerDirective {
	/** Conteneur du panneau, aligné sur son bord droit. */
	readonly container = input.required<HTMLElement>();
	/** Largeur choisie (px) ; `null` : largeur par défaut (CSS). */
	readonly width = model<number | null>(null);
	protected readonly minWidth = PANEL_MIN_WIDTH;
	protected readonly resizing = signal(false);
	protected readonly maxWidth = signal(PANEL_MIN_WIDTH);
	private readonly measured = signal<number | null>(null);
	private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

	constructor() {
		afterNextRender(() => this.measure());
	}

	protected valueNow(): number | null {
		return this.width() ?? this.measured();
	}

	protected onPointerDown(event: PointerEvent): void {
		if (event.button !== 0) return;
		event.preventDefault();
		this.host.setPointerCapture?.(event.pointerId);
		this.host.focus();
		this.measure();
		this.resizing.set(true);
	}

	protected onPointerMove(event: PointerEvent): void {
		if (!this.resizing()) return;
		this.width.set(this.clamp(this.container().getBoundingClientRect().right - event.clientX));
	}

	protected onPointerUp(event: PointerEvent): void {
		if (!this.resizing()) return;
		this.resizing.set(false);
		if (this.host.hasPointerCapture?.(event.pointerId)) this.host.releasePointerCapture(event.pointerId);
		this.measure();
	}

	protected onKeydown(event: KeyboardEvent): void {
		const current = this.measure();
		const next: Record<string, number> = {
			ArrowLeft: current + KEY_STEP,
			ArrowRight: current - KEY_STEP,
			Home: PANEL_MIN_WIDTH,
			End: Number.MAX_SAFE_INTEGER
		};
		if (!(event.key in next)) return;
		event.preventDefault();
		this.width.set(this.clamp(next[event.key]));
		this.measured.set(this.width());
	}

	/** Largeur actuelle du panneau (bord droit du conteneur moins celui de la poignée, qui le jouxte). */
	private measure(): number {
		const container = this.container().getBoundingClientRect();
		this.maxWidth.set(Math.max(PANEL_MIN_WIDTH, Math.round(container.width - THREAD_MIN_WIDTH)));
		const current = this.clamp(Math.round(container.right - this.host.getBoundingClientRect().left - this.host.offsetWidth / 2));
		this.measured.set(current);
		return current;
	}

	private clamp(value: number): number {
		return Math.round(Math.min(Math.max(value, PANEL_MIN_WIDTH), this.maxWidth()));
	}
}
