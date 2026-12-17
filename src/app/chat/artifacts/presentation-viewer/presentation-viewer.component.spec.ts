import {Component, input} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {MatIcon} from '@angular/material/icon';
import {provideTranslateService} from '@ngx-translate/core';
import {Observable, Subject, of, throwError} from 'rxjs';
import {Artifact} from '../../../shared/model/artifact';
import {ArtifactsStore} from '../artifacts.store';
import {PresentationViewerComponent, SLIDE_CONCURRENCY} from './presentation-viewer.component';

@Component({selector: 'mat-icon', template: ''})
class MatIconStubComponent {
	readonly svgIcon = input<string>();
}

const aDeck = (titles: string[], patch: Partial<Artifact> = {}): Artifact => ({
	id: 'p1',
	type: 'presentation',
	title: 'Deck',
	content: JSON.stringify({slides: titles.map((title, index) => ({layout: 'content', title, ...(index === 0 ? {notes: 'Bonjour'} : {})}))}),
	createdAt: '2026-12-14T09:00:00Z',
	updatedAt: '2026-12-14T09:00:00Z',
	...patch
});

describe('PresentationViewerComponent', () => {
	let fixture: ComponentFixture<PresentationViewerComponent>;
	let store: {slide: jest.Mock};
	let created: number;
	let revoked: string[];
	const element = (): HTMLElement => fixture.nativeElement;
	const query = <T extends Element = HTMLElement>(selector: string): T | null => element().querySelector<T>(selector);
	const click = (selector: string): void => {
		query<HTMLButtonElement>(selector).click();
		fixture.detectChanges();
	};
	const show = (artifact: Artifact): void => {
		fixture.componentRef.setInput('artifact', artifact);
		fixture.detectChanges();
	};
	const currentImage = (): string | undefined => query<HTMLImageElement>('.slides-current img')?.getAttribute('src');

	beforeEach(() => {
		created = 0;
		revoked = [];
		URL.createObjectURL = jest.fn(() => `blob:${++created}`);
		URL.revokeObjectURL = jest.fn((url: string) => revoked.push(url));
		store = {slide: jest.fn((): Observable<Blob> => of(new Blob(['png'])))};
		TestBed.configureTestingModule({
			imports: [PresentationViewerComponent],
			providers: [provideTranslateService(), {provide: ArtifactsStore, useValue: store}]
		});
		TestBed.overrideComponent(PresentationViewerComponent, {remove: {imports: [MatIcon]}, add: {imports: [MatIconStubComponent]}});
		fixture = TestBed.createComponent(PresentationViewerComponent);
		show(aDeck(['Intro', 'Suite', 'Fin']));
	});

	afterEach(() => fixture?.destroy());

	it('affiche la diapositive courante, ses notes et les miniatures', () => {
		expect(store.slide.mock.calls).toEqual([
			['p1', 1],
			['p1', 2],
			['p1', 3]
		]);
		expect(currentImage()).toBe('blob:1');
		expect(query('.slides-current img')?.getAttribute('alt')).toBe('Intro');
		expect(query('.slides-notes')?.textContent).toContain('Bonjour');
		const thumbnails = element().querySelectorAll('.slides-thumbnail');
		expect(thumbnails).toHaveLength(3);
		expect(thumbnails[0].getAttribute('aria-current')).toBe('true');
		expect(query<HTMLButtonElement>('.slides-previous')?.disabled).toBe(true);
	});

	it('navigue par les boutons, les miniatures et les flèches du clavier', () => {
		click('.slides-next');
		expect(currentImage()).toBe('blob:2');
		expect(query('.slides-notes')).toBeNull();

		(element().querySelectorAll('.slides-thumbnail')[2] as HTMLButtonElement).click();
		fixture.detectChanges();
		expect(query<HTMLButtonElement>('.slides-next')?.disabled).toBe(true);
		element().dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight'}));
		fixture.detectChanges();
		expect(currentImage()).toBe('blob:3');

		element().dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowLeft'}));
		fixture.detectChanges();
		click('.slides-previous');
		expect(currentImage()).toBe('blob:1');
	});

	it('charge la diapositive courante en premier, quelques aperçus à la fois', () => {
		const pending = new Map<number, Subject<Blob>>();
		store.slide.mockImplementation((_: string, number: number) => {
			const subject = new Subject<Blob>();
			pending.set(number, subject);
			return subject;
		});
		show(aDeck(['A', 'B', 'C', 'D', 'E'], {id: 'p2'}));
		expect(query('.slides-current')?.textContent).toContain('artifacts.slides.loading');
		click('.slides-next');

		show(aDeck(['A', 'B', 'C', 'D', 'E'], {id: 'p2', updatedAt: '2026-12-14T10:00:00Z'}));

		expect(store.slide.mock.calls.slice(-SLIDE_CONCURRENCY).map(([, number]) => number as number)).toEqual([2, 1, 3]);
	});

	it('signale un aperçu en échec et le recharge', () => {
		store.slide.mockReturnValue(throwError(() => new Error('500')));
		show(aDeck(['A'], {id: 'p2'}));
		expect(query('.artifacts-error')?.textContent).toContain('artifacts.slides.error');

		store.slide.mockReturnValue(of(new Blob(['png'])));
		click('.slides-retry');

		expect(query('.artifacts-error')).toBeNull();
		expect(currentImage()).toMatch(/^blob:/);
	});

	it('garde la position sur une nouvelle version et libère les aperçus retirés', () => {
		click('.slides-next');
		click('.slides-next');

		show(aDeck(['Intro', 'Suite'], {updatedAt: '2026-12-14T10:00:00Z'}));

		expect(query('.slides-position')?.textContent).toContain('artifacts.slides.position');
		expect(query('.slides-current img')?.getAttribute('alt')).toBe('Suite');
		expect(revoked).toEqual(expect.arrayContaining(['blob:3', 'blob:1', 'blob:2']));
		expect(element().querySelectorAll('.slides-thumbnail')).toHaveLength(2);
	});

	it('revient au début pour une autre présentation et libère les aperçus à la destruction', () => {
		click('.slides-next');

		show(aDeck(['Autre'], {id: 'p2'}));
		expect(revoked).toEqual(['blob:1', 'blob:2', 'blob:3']);
		expect(query('.slides-current img')?.getAttribute('alt')).toBe('Autre');

		fixture.destroy();
		expect(revoked).toEqual(['blob:1', 'blob:2', 'blob:3', 'blob:4']);
	});

	it('prépare une question sur la diapositive courante', () => {
		const asked: string[] = [];
		fixture.componentInstance.asked.subscribe(prompt => asked.push(prompt));

		click('.slides-ask');

		expect(asked).toEqual(['artifacts.slides.ask.prompt\n\n']);
	});

	it('signale un plan illisible', () => {
		show(aDeck([], {id: 'p2', content: 'pas du JSON'}));

		expect(query('.artifacts-error')?.textContent).toContain('artifacts.error');
		expect(query('.slides-toolbar')).toBeNull();
		fixture.componentInstance.askZia();
		fixture.componentInstance.go(0);
		expect(fixture.componentInstance.index()).toBe(0);
	});
});
