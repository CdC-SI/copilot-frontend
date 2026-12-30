import {Component, signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {PANEL_MIN_WIDTH, PanelResizerDirective, THREAD_MIN_WIDTH} from './panel-resizer.directive';

@Component({
	template: `<div #main class="main"><div class="handle" zcoPanelResizer [container]="main" [(width)]="width"></div></div>`,
	imports: [PanelResizerDirective]
})
class HostComponent {
	readonly width = signal<number | null>(null);
}

describe('PanelResizerDirective', () => {
	const containerRight = 1300;
	let containerWidth: number;
	let resizeContainer: () => void;
	const disconnect = jest.fn();
	const defaultWidth = 500;
	const maxWidth = 1200 - THREAD_MIN_WIDTH;
	let fixture: ComponentFixture<HostComponent>;
	let handle: HTMLElement;

	const width = (): number | null => fixture.componentInstance.width();
	const pointer = (type: string, clientX: number, button = 0): void => {
		const event = new MouseEvent(type, {clientX, button, bubbles: true, cancelable: true});
		Object.defineProperty(event, 'pointerId', {value: 1});
		handle.dispatchEvent(event);
		fixture.detectChanges();
	};
	const key = (name: string): KeyboardEvent => {
		const event = new KeyboardEvent('keydown', {key: name, cancelable: true});
		handle.dispatchEvent(event);
		fixture.detectChanges();
		return event;
	};

	beforeEach(() => {
		containerWidth = 1200;
		(globalThis as {ResizeObserver?: unknown}).ResizeObserver = class {
			disconnect = disconnect;

			constructor(callback: () => void) {
				resizeContainer = callback;
			}
			observe(): void {
				// Le test déclenche le rappel lui-même.
			}
		};
		fixture = TestBed.createComponent(HostComponent);
		const element = fixture.nativeElement as HTMLElement;
		fixture.detectChanges();
		const container = element.querySelector<HTMLElement>('.main');
		handle = element.querySelector<HTMLElement>('.handle');
		container.getBoundingClientRect = () => ({right: containerRight, width: containerWidth}) as DOMRect;
		// La poignée (8 px) est centrée sur le bord gauche du panneau.
		handle.getBoundingClientRect = () => ({left: containerRight - (width() ?? defaultWidth) - 4}) as DOMRect;
		Object.defineProperty(handle, 'offsetWidth', {value: 8});
	});

	afterEach(() => delete (globalThis as {ResizeObserver?: unknown}).ResizeObserver);

	it('est un séparateur vertical focalisable', () => {
		expect(handle.getAttribute('role')).toBe('separator');
		expect(handle.getAttribute('aria-orientation')).toBe('vertical');
		expect(handle.getAttribute('tabindex')).toBe('0');
		expect(handle.getAttribute('aria-valuemin')).toBe(String(PANEL_MIN_WIDTH));
	});

	it('suit le pointeur pendant le glissement, dans les bornes', () => {
		pointer('pointerdown', containerRight - defaultWidth);
		expect(handle.classList).toContain('resizing');
		expect(document.activeElement).toBe(handle);
		expect(handle.getAttribute('aria-valuemax')).toBe(String(maxWidth));

		pointer('pointermove', containerRight - 650);
		expect(width()).toBe(650);
		expect(handle.getAttribute('aria-valuenow')).toBe('650');

		pointer('pointermove', 0);
		expect(width()).toBe(maxWidth);

		pointer('pointermove', containerRight - 100);
		expect(width()).toBe(PANEL_MIN_WIDTH);

		pointer('pointerup', containerRight - 100);
		expect(handle.classList).not.toContain('resizing');
		pointer('pointermove', containerRight - 650);
		expect(width()).toBe(PANEL_MIN_WIDTH);
	});

	it('ignore les autres boutons de la souris', () => {
		pointer('pointerdown', containerRight - defaultWidth, 2);
		pointer('pointermove', containerRight - 650);

		expect(width()).toBeNull();
	});

	it('se règle au clavier : flèches, Début et Fin', () => {
		expect(key('ArrowLeft').defaultPrevented).toBe(true);
		expect(width()).toBe(defaultWidth + 32);

		key('ArrowRight');
		key('ArrowRight');
		expect(width()).toBe(defaultWidth - 32);

		key('End');
		expect(width()).toBe(maxWidth);
		expect(handle.getAttribute('aria-valuenow')).toBe(String(maxWidth));

		key('Home');
		expect(width()).toBe(PANEL_MIN_WIDTH);

		expect(key('Tab').defaultPrevented).toBe(false);
		expect(width()).toBe(PANEL_MIN_WIDTH);
	});

	it('revient à la largeur par défaut au double-clic', () => {
		key('ArrowLeft');

		expect(handle.getAttribute('aria-valuenow')).toBe(String(defaultWidth + 32));

		handle.dispatchEvent(new MouseEvent('dblclick'));
		fixture.detectChanges();

		expect(width()).toBeNull();
		expect(handle.getAttribute('aria-valuenow')).toBe(String(defaultWidth));
	});

	it('met à jour les bornes quand le conteneur change de taille, et cesse d’observer à la destruction', () => {
		containerWidth = 900;
		resizeContainer();
		fixture.detectChanges();

		expect(handle.getAttribute('aria-valuemax')).toBe(String(900 - THREAD_MIN_WIDTH));
		expect(handle.getAttribute('aria-valuenow')).toBe(String(defaultWidth));

		fixture.destroy();
		expect(disconnect).toHaveBeenCalled();
	});
});
