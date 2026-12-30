// En premier : remplace ng2-charts (cf. testing/admin) avant le chargement du composant.
import {aMessageFeedback, aSourceFeedback} from '../../../../testing/admin';
import {Directive, input} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {provideTranslateService} from '@ngx-translate/core';
import {BaseChartDirective} from 'ng2-charts';
import {FeedbackEntry, FeedbackView, IMessageFeedback} from '../../../shared/model/feedback';
import {FeedbackChartsComponent} from './feedback-charts.component';

/** Graphiques Chart.js remplacés : jsdom n'a pas de canvas. */
@Directive({selector: 'canvas[baseChart]'})
class BaseChartStubDirective {
	readonly data = input<unknown>();
	readonly type = input<string>();
	readonly options = input<unknown>();
}

describe('FeedbackChartsComponent', () => {
	let fixture: ComponentFixture<FeedbackChartsComponent>;
	const element = (): HTMLElement => fixture.nativeElement;
	const kpis = (): string[] => Array.from(element().querySelectorAll('.kpi .value')).map(value => value.textContent?.trim() ?? '');
	const charts = (): BaseChartStubDirective[] =>
		fixture.debugElement.queryAll(By.directive(BaseChartStubDirective)).map(debug => debug.injector.get(BaseChartStubDirective));

	const render = (view: FeedbackView, entries: FeedbackEntry[]): void => {
		fixture.componentRef.setInput('view', view);
		fixture.componentRef.setInput('entries', entries);
		fixture.detectChanges();
	};

	beforeEach(() => {
		TestBed.configureTestingModule({imports: [FeedbackChartsComponent], providers: [provideTranslateService()]});
		TestBed.overrideComponent(FeedbackChartsComponent, {remove: {imports: [BaseChartDirective]}, add: {imports: [BaseChartStubDirective]}});
		fixture = TestBed.createComponent(FeedbackChartsComponent);
	});

	it('résume la période et trace les retours par jour et les négatifs par catégorie', () => {
		render('ANSWERS', [
			aMessageFeedback({id: 1, timestamp: '2026-01-15T09:00:00', category: 'WRONG_ANSWER'}),
			aMessageFeedback({id: 2, timestamp: '2026-01-14T09:00:00'}),
			aMessageFeedback({id: 3, timestamp: '2026-01-14T10:00:00', category: undefined}),
			aMessageFeedback({id: 4, timestamp: '2026-01-15T10:00:00', score: 1, category: undefined, status: 'TREATED'})
		]);

		expect(kpis()).toEqual(['4', '👍 1', '👎 3', '25 %', '3']);
		expect(element().querySelector('.to-treat')?.classList).toContain('highlight');
		const [timeline, breakdown] = charts().map(chart => chart.data());
		expect(timeline).toEqual({
			labels: ['14.01.2026', '15.01.2026'],
			datasets: [
				expect.objectContaining({label: 'admin.feedback.positive', data: [0, 1]}),
				expect.objectContaining({label: 'admin.feedback.negative', data: [2, 1]})
			]
		});
		expect(breakdown).toEqual({
			labels: ['feedback.category.WRONG_ANSWER', 'feedback.category.INCOMPLETE_ANSWER', 'admin.feedback.chart.unspecified'],
			datasets: [expect.objectContaining({data: [1, 1, 1]})]
		});
		expect(element().textContent).toContain('admin.feedback.chart.byCategory');
	});

	it('répartit les traductions par type d’erreur', () => {
		const translation: Partial<IMessageFeedback> = {feedbackType: 'TRANSLATION', category: undefined};
		render('TRANSLATIONS', [
			aMessageFeedback({...translation, id: 1, errorType: 'TERMINOLOGY'}),
			aMessageFeedback({...translation, id: 2, errorType: 'TERMINOLOGY'}),
			aMessageFeedback({...translation, id: 3})
		]);

		expect(charts()[1].data()).toEqual({
			labels: ['translation-feedback.type.TERMINOLOGY', 'admin.feedback.chart.unspecified'],
			datasets: [expect.objectContaining({data: [2, 1]})]
		});
		expect(element().textContent).toContain('admin.feedback.chart.byErrorType');
	});

	it('classe les documents les plus signalés, huit au plus', () => {
		const documents = Array.from({length: 9}, (_, i) => aSourceFeedback({id: i, documentId: `doc-${i}`, documentTitle: `d${i}.pdf`}));
		render('SOURCES', [...documents, aSourceFeedback({id: 20, documentId: 'doc-5', documentTitle: 'd5.pdf'})]);

		const breakdown = charts()[1].data() as {labels: string[]};
		expect(breakdown.labels).toHaveLength(8);
		expect(breakdown.labels[0]).toBe('d5.pdf');
		expect(element().textContent).toContain('admin.feedback.chart.byDocument');
	});

	it('regroupe par jour dans le fuseau du navigateur', () => {
		render('ANSWERS', [
			aMessageFeedback({id: 1, timestamp: new Date(2026, 0, 15, 23, 30).toISOString()}),
			aMessageFeedback({id: 2, timestamp: new Date(2026, 0, 15, 0, 30).toISOString()})
		]);

		expect((charts()[0].data() as {labels: string[]}).labels).toEqual(['15.01.2026']);
	});

	it('distingue deux documents de même titre', () => {
		render('SOURCES', [aSourceFeedback({id: 1, documentId: 'doc-1'}), aSourceFeedback({id: 2, documentId: 'doc-2'})]);

		expect(charts()[1].data()).toEqual({labels: ['directive-avs.pdf', 'directive-avs.pdf'], datasets: [expect.objectContaining({data: [1, 1]})]});
	});

	it('signale l’absence de retour négatif', () => {
		render('SOURCES', [aSourceFeedback({feedbackType: 'POSITIVE', status: 'TREATED'})]);

		expect(kpis()).toEqual(['1', '👍 1', '👎 0', '100 %', '0']);
		expect(charts()).toHaveLength(1);
		expect(element().querySelector('.empty')?.textContent).toContain('admin.feedback.chart.noNegative');
		expect(element().querySelector('.to-treat')?.classList).not.toContain('highlight');
	});

	it('n’affiche pas de graphique sans feedback', () => {
		render('ANSWERS', []);

		expect(kpis()).toEqual(['0', '👍 0', '👎 0', '–', '0']);
		expect(charts()).toHaveLength(0);
	});
});
