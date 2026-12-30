import {ComponentFixture, TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {provideNoopAnimations} from '@angular/platform-browser/animations';
import {MatSort, Sort} from '@angular/material/sort';
import {provideTranslateService} from '@ngx-translate/core';
import {aMessageFeedback, aSourceFeedback, provideFakeIcons} from '../../../../testing/admin';
import {FeedbackEntry, FeedbackStatus, FeedbackView} from '../../../shared/model/feedback';
import {FeedbackStatusSelectComponent} from '../feedback-status-select/feedback-status-select.component';
import {FeedbackListComponent} from './feedback-list.component';

describe('FeedbackListComponent', () => {
	let fixture: ComponentFixture<FeedbackListComponent>;
	let component: FeedbackListComponent;
	let opened: FeedbackEntry[];
	let changes: {entries: FeedbackEntry[]; status: FeedbackStatus}[];
	let sorts: Sort[];
	const element = (): HTMLElement => fixture.nativeElement;
	const rows = (): HTMLTableRowElement[] => Array.from(element().querySelectorAll<HTMLTableRowElement>('tr.mat-mdc-row'));
	const headers = (): string[] => Array.from(element().querySelectorAll('th')).map(th => th.textContent?.trim() ?? '');
	const checkbox = (row: number): HTMLInputElement => rows()[row].querySelector<HTMLInputElement>('mat-checkbox input');
	const headerCheckbox = (): HTMLInputElement => element().querySelector<HTMLInputElement>('th mat-checkbox input');
	const bulkButtons = (): HTMLButtonElement[] => Array.from(element().querySelectorAll<HTMLButtonElement>('.bulk-bar button'));
	const answers = (count: number): FeedbackEntry[] => Array.from({length: count}, (_, i) => aMessageFeedback({id: i + 1, question: `Q${i + 1}`}));

	const render = (inputs: {view?: FeedbackView; rows?: FeedbackEntry[]; loading?: boolean; selectedId?: number | null} = {}): void => {
		fixture.componentRef.setInput('view', inputs.view ?? 'ANSWERS');
		fixture.componentRef.setInput('rows', inputs.rows ?? answers(3));
		fixture.componentRef.setInput('sort', {active: 'timestamp', direction: 'desc'});
		if (inputs.loading !== undefined) fixture.componentRef.setInput('loading', inputs.loading);
		if (inputs.selectedId !== undefined) fixture.componentRef.setInput('selectedId', inputs.selectedId);
		fixture.detectChanges();
	};

	beforeEach(() => {
		TestBed.configureTestingModule({
			imports: [FeedbackListComponent],
			providers: [provideTranslateService(), provideFakeIcons(), provideNoopAnimations()]
		});
		fixture = TestBed.createComponent(FeedbackListComponent);
		component = fixture.componentInstance;
		opened = [];
		changes = [];
		sorts = [];
		component.opened.subscribe(entry => opened.push(entry));
		component.statusChange.subscribe(change => changes.push(change));
		component.sortChange.subscribe(sort => sorts.push(sort));
	});

	it('adapte les colonnes à la vue', () => {
		render();
		expect(headers()).toEqual(['', 'date', 'score', 'category', 'question', 'comment', 'status', '']);

		render({
			view: 'TRANSLATIONS',
			rows: [aMessageFeedback({feedbackType: 'TRANSLATION', errorType: 'TERMINOLOGY', sourceLanguage: 'de', targetLanguage: 'fr'})]
		});
		expect(headers()).toEqual([
			'',
			'date',
			'score',
			'translation-feedback.box.type',
			'admin.feedback.languages',
			'admin.feedback.segment',
			'translation-feedback.box.correction',
			'comment',
			'status',
			''
		]);
		expect(rows()[0].textContent).toContain('translation-feedback.type.TERMINOLOGY');
		expect(rows()[0].textContent).toContain('de → fr');

		render({view: 'SOURCES', rows: [aSourceFeedback({feedbackType: 'POSITIVE'})]});
		expect(headers()).toContain('document.title');
		expect(rows()[0].textContent).toContain('directive-avs.pdf');
		expect(rows()[0].querySelector('.pos')?.textContent).toBe('👍');
	});

	it('ouvre le détail au clic sur une ligne et met en évidence le feedback ouvert', () => {
		render({selectedId: 2});

		rows()[0].click();
		rows()[1].querySelector<HTMLButtonElement>('.actions button:last-child').click();

		expect(opened.map(entry => entry.id)).toEqual([1, 2]);
		expect(rows()[1].classList).toContain('selected');
		expect(rows()[0].classList).not.toContain('selected');
	});

	it('marque traité en un clic et relaie le statut choisi', () => {
		render({rows: [aMessageFeedback({id: 1}), aMessageFeedback({id: 2, status: 'TREATED'})]});

		expect(rows()[1].querySelectorAll('.actions button')).toHaveLength(1);
		rows()[0].querySelector<HTMLButtonElement>('.actions button').click();
		fixture.debugElement.queryAll(By.directive(FeedbackStatusSelectComponent))[1].componentInstance.statusChange.emit('OBSOLETE');

		expect(changes.map(({entries, status}) => [entries.map(entry => entry.id), status])).toEqual([
			[[1], 'TREATED'],
			[[2], 'OBSOLETE']
		]);
		expect(opened).toEqual([]);
	});

	it('change le statut d’une sélection en lot', () => {
		render();
		expect(element().querySelector('.bulk-bar')).toBeNull();

		checkbox(0).click();
		checkbox(2).click();
		fixture.detectChanges();
		expect(opened).toEqual([]);
		expect(headerCheckbox().indeterminate).toBe(true);
		expect(element().querySelector('.bulk-count')?.textContent).toContain('admin.feedback.bulk.selected');

		bulkButtons()[0].click();
		fixture.detectChanges();

		expect(changes).toEqual([{entries: [expect.objectContaining({id: 1}), expect.objectContaining({id: 3})], status: 'TREATED'}]);
		expect(element().querySelector('.bulk-bar')).toBeNull();
	});

	it('propose obsolète, remise à traiter et désélection', () => {
		render();
		checkbox(1).click();
		fixture.detectChanges();
		bulkButtons()[1].click();
		checkbox(1).click();
		fixture.detectChanges();
		bulkButtons()[2].click();
		checkbox(1).click();
		fixture.detectChanges();
		bulkButtons()[3].click();
		fixture.detectChanges();

		expect(changes.map(change => change.status)).toEqual(['OBSOLETE', 'NEW']);
		expect(component.selection()).toEqual([]);
	});

	it('coche puis décoche toute la page, et oublie la sélection au changement de vue', () => {
		render();

		headerCheckbox().click();
		fixture.detectChanges();
		expect(component.selection()).toHaveLength(3);
		expect(headerCheckbox().checked).toBe(true);

		headerCheckbox().click();
		fixture.detectChanges();
		expect(component.selection()).toEqual([]);

		checkbox(0).click();
		checkbox(0).click();
		expect(component.selection()).toEqual([]);
		checkbox(0).click();
		render({view: 'PASSAGES'});
		expect(component.selection()).toEqual([]);
	});

	it('pagine et suit le feedback ouvert d’une page à l’autre', () => {
		render({rows: answers(30)});
		expect(rows()).toHaveLength(25);

		render({rows: answers(30), selectedId: 28});
		expect(component.pageIndex()).toBe(1);
		expect(rows()).toHaveLength(5);

		component.onPage({pageIndex: 0, pageSize: 50, length: 30});
		fixture.detectChanges();
		expect(rows()).toHaveLength(30);
	});

	it('ramène la page dans les bornes quand la liste raccourcit', () => {
		render({rows: answers(30)});
		component.onPage({pageIndex: 1, pageSize: 25, length: 30});

		render({rows: answers(10)});
		expect(component.pageIndex()).toBe(0);

		render({rows: []});
		expect(component.pageIndex()).toBe(0);
		expect(element().querySelector('.empty-state')?.textContent).toContain('admin.feedback.empty');
	});

	it('montre le chargement et relaie le tri', () => {
		render({rows: [], loading: true});

		expect(element().querySelector('mat-progress-bar')).not.toBeNull();
		expect(element().querySelector('.empty-state')?.textContent).toContain('admin.feedback.loading');
		fixture.debugElement.query(By.directive(MatSort)).injector.get(MatSort).sortChange.emit({active: 'score', direction: 'asc'});
		expect(sorts).toEqual([{active: 'score', direction: 'asc'}]);
	});
});
