import {Component, input, output} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {provideNoopAnimations} from '@angular/platform-browser/animations';
import {Sort} from '@angular/material/sort';
import {TestbedHarnessEnvironment} from '@angular/cdk/testing/testbed';
import {MatButtonToggleGroupHarness} from '@angular/material/button-toggle/testing';
import {MatSelectHarness} from '@angular/material/select/testing';
import {provideTranslateService} from '@ngx-translate/core';
import {BehaviorSubject, Subject, of, throwError} from 'rxjs';
import {aMessageFeedback, aSourceFeedback, provideFakeIcons} from '../../../testing/admin';
import {NotificationMock, notificationMock, provideNotificationMock} from '../../../testing/angular';
import {FeedbackEntry, FeedbackNewCounts, FeedbackStatus, FeedbackView, IMessageFeedback, ISourceFeedback} from '../../shared/model/feedback';
import {FeedbackService} from '../../shared/services/feedback.service';
import {FeedbackChartsComponent} from './feedback-charts/feedback-charts.component';
import {FeedbackDetailComponent} from './feedback-detail/feedback-detail.component';
import {FeedbackKpiComponent} from './feedback-kpi.component';
import {FeedbackListComponent} from './feedback-list/feedback-list.component';

@Component({selector: 'zco-feedback-charts', template: ''})
class ChartsStubComponent {
	readonly view = input<FeedbackView>();
	readonly entries = input<FeedbackEntry[]>();
}

@Component({selector: 'zco-feedback-list', template: ''})
class ListStubComponent {
	readonly view = input<FeedbackView>();
	readonly rows = input<FeedbackEntry[]>();
	readonly sort = input<Sort>();
	readonly loading = input<boolean>();
	readonly selectedId = input<number | null>();
	readonly sortChange = output<Sort>();
	readonly opened = output<FeedbackEntry>();
	readonly statusChange = output<{entries: FeedbackEntry[]; status: FeedbackStatus}>();
}

@Component({selector: 'zco-feedback-detail', template: ''})
class DetailStubComponent {
	readonly view = input<FeedbackView>();
	readonly entry = input<FeedbackEntry>();
	readonly position = input<number>();
	readonly total = input<number>();
	readonly step = output<number>();
	readonly closed = output<void>();
	readonly statusChange = output<FeedbackStatus>();
}

const counts = (partial: Partial<FeedbackNewCounts> = {}): FeedbackNewCounts => ({answers: 0, passages: 0, translations: 0, sources: 0, total: 0, ...partial});

describe('FeedbackKpiComponent', () => {
	let fixture: ComponentFixture<FeedbackKpiComponent>;
	let component: FeedbackKpiComponent;
	let notifications: NotificationMock;
	let answers: IMessageFeedback[];
	let translations: IMessageFeedback[];
	let sources: ISourceFeedback[];
	let feedbackService: {
		newFeedbackCounts$: BehaviorSubject<FeedbackNewCounts | null>;
		listMessageFeedback: jest.Mock;
		listSourceFeedback: jest.Mock;
		updateStatuses: jest.Mock;
		refreshNewFeedbackCount: jest.Mock;
	};
	const element = (): HTMLElement => fixture.nativeElement;
	const ids = (entries: FeedbackEntry[]): number[] => entries.map(entry => entry.id);
	const list = (): ListStubComponent => fixture.debugElement.query(By.directive(ListStubComponent)).componentInstance;
	const detail = (): DetailStubComponent | undefined => fixture.debugElement.query(By.directive(DetailStubComponent))?.componentInstance;
	const charts = (): ChartsStubComponent => fixture.debugElement.query(By.directive(ChartsStubComponent)).componentInstance;
	const harnesses = async (): Promise<MatButtonToggleGroupHarness[]> => TestbedHarnessEnvironment.loader(fixture).getAllHarnesses(MatButtonToggleGroupHarness);

	beforeEach(() => {
		answers = [
			aMessageFeedback({id: 1, timestamp: '2026-01-14T09:00:00', category: 'WRONG_ANSWER', question: 'b'}),
			aMessageFeedback({id: 2, timestamp: '2026-01-15T09:00:00', question: 'a'}),
			aMessageFeedback({id: 3, timestamp: '2026-01-13T09:00:00', status: 'TREATED', score: 1, category: undefined, question: 'c'}),
			aMessageFeedback({id: 4, timestamp: '2026-01-12T09:00:00', segment: '65 ans'})
		];
		translations = [
			aMessageFeedback({id: 21, feedbackType: 'TRANSLATION', errorType: 'TERMINOLOGY', sourceLanguage: 'de', targetLanguage: 'fr', category: undefined}),
			aMessageFeedback({id: 22, feedbackType: 'TRANSLATION', errorType: 'OMISSION', sourceLanguage: 'it', targetLanguage: 'fr', category: undefined})
		];
		sources = [
			aSourceFeedback({id: 11, documentId: 'doc-1'}),
			aSourceFeedback({id: 12, documentId: 'doc-2', documentTitle: undefined, documentUrl: 'https://www.ahv-iv.ch', status: 'OBSOLETE'})
		];
		notifications = notificationMock();
		feedbackService = {
			newFeedbackCounts$: new BehaviorSubject<FeedbackNewCounts | null>(null),
			listMessageFeedback: jest.fn((_range, _details, _status, _category, type) => of(type === 'TRANSLATION' ? translations : answers)),
			listSourceFeedback: jest.fn(() => of(sources)),
			updateStatuses: jest.fn(() => of(undefined)),
			refreshNewFeedbackCount: jest.fn()
		};
		TestBed.configureTestingModule({
			imports: [FeedbackKpiComponent],
			providers: [
				provideTranslateService(),
				provideFakeIcons(),
				provideNoopAnimations(),
				provideNotificationMock(notifications),
				{provide: FeedbackService, useValue: feedbackService}
			]
		});
		TestBed.overrideComponent(FeedbackKpiComponent, {
			remove: {imports: [FeedbackChartsComponent, FeedbackListComponent, FeedbackDetailComponent]},
			add: {imports: [ChartsStubComponent, ListStubComponent, DetailStubComponent]}
		});
		fixture = TestBed.createComponent(FeedbackKpiComponent);
		component = fixture.componentInstance;
		fixture.detectChanges();
	});

	it('charge réponses, traductions et sources de la période et compte les feedbacks à traiter par vue', () => {
		expect(feedbackService.listMessageFeedback).toHaveBeenCalledWith('30d', true, undefined, undefined, 'ANSWER');
		expect(feedbackService.listMessageFeedback).toHaveBeenCalledWith('30d', true, undefined, undefined, 'TRANSLATION');
		expect(feedbackService.listSourceFeedback).toHaveBeenCalledWith('30d');
		expect(component.newByView()).toEqual({ANSWERS: 2, PASSAGES: 1, TRANSLATIONS: 2, SOURCES: 1});
		expect(Array.from(element().querySelectorAll('.new-count')).map(count => count.textContent?.trim())).toEqual(['2', '1', '2', '1']);
		expect(component.loading()).toBe(false);
		expect(ids(charts().entries())).toEqual([1, 2, 3]);
		expect(ids(list().rows())).toEqual([2, 1]);
		expect(Array.from(element().querySelectorAll('.tab-count')).map(count => count.textContent?.trim())).toEqual(['2', '1', '0', '3']);
	});

	it('change de vue et de période depuis les bascules', async () => {
		const [views, ranges] = await harnesses();
		await (await views.getToggles())[1].check();
		expect(component.view()).toBe('PASSAGES');
		expect(ids(list().rows())).toEqual([4]);

		await (await ranges.getToggles())[0].check();
		expect(feedbackService.listMessageFeedback).toHaveBeenLastCalledWith('7d', true, undefined, undefined, 'TRANSLATION');
	});

	it('signale les feedbacks à traiter antérieurs à la période et permet de tout afficher', () => {
		feedbackService.newFeedbackCounts$.next(counts({answers: 5, total: 9}));
		fixture.detectChanges();

		expect(component.olderNew()).toBe(3);
		element().querySelector<HTMLButtonElement>('.older-new button').click();
		fixture.detectChanges();

		expect(component.range()).toBe('all');
		expect(feedbackService.listSourceFeedback).toHaveBeenLastCalledWith('all');
		feedbackService.newFeedbackCounts$.next(counts({answers: 1}));
		fixture.detectChanges();
		expect(element().querySelector('.older-new')).toBeNull();
	});

	it('filtre par statut, puis par catégorie', async () => {
		const [, , statuses] = await harnesses();
		await (await statuses.getToggles())[3].check();
		expect(ids(list().rows())).toEqual([2, 1, 3]);

		const select = await TestbedHarnessEnvironment.loader(fixture).getHarness(MatSelectHarness);
		await select.open();
		const options = await select.getOptions();
		expect(await Promise.all(options.map(option => option.getText()))).toEqual([
			'admin.feedback.filter.all',
			'feedback.category.INCOMPLETE_ANSWER',
			'feedback.category.WRONG_ANSWER'
		]);
		await options[2].click();

		expect(ids(list().rows())).toEqual([1]);
		expect(component.statusCounts()).toEqual({ALL: 1, NEW: 1, TREATED: 0, OBSOLETE: 0});
		component.setFilter('category', '');
		expect(component.filters()).toEqual({status: 'ALL', category: undefined});
	});

	it('propose les filtres de chaque vue et oublie les filtres au changement de vue', () => {
		component.setFilter('category', 'WRONG_ANSWER');
		component.setView('TRANSLATIONS');
		expect(component.filters()).toEqual({status: 'NEW'});
		expect(component.filterFields().map(field => [field.key, field.options.map(option => option.value)])).toEqual([
			['errorType', ['OMISSION', 'TERMINOLOGY']],
			['language', ['de → fr', 'it → fr']]
		]);
		component.setFilter('language', 'it → fr');
		expect(ids(component.rows())).toEqual([22]);
		component.setFilter('language', undefined);
		component.setFilter('errorType', 'TERMINOLOGY');
		expect(ids(component.rows())).toEqual([21]);

		component.setView('SOURCES');
		expect(component.filterFields()[0].options).toEqual([
			{value: 'doc-1', label: 'directive-avs.pdf'},
			{value: 'doc-2', label: 'https://www.ahv-iv.ch'}
		]);
		component.setStatusFilter('ALL');
		component.setFilter('documentId', 'doc-2');
		expect(ids(component.rows())).toEqual([12]);

		component.setView('SOURCES');
		expect(component.filters().documentId).toBe('doc-2');
	});

	it('trie la liste selon la colonne choisie', () => {
		component.setStatusFilter('ALL');
		list().sortChange.emit({active: 'question', direction: 'asc'});
		expect(ids(component.rows())).toEqual([2, 1, 3]);
		component.sort.set({active: 'score', direction: 'desc'});
		expect(ids(component.rows())[0]).toBe(3);
		component.sort.set({active: 'timestamp', direction: ''});
		expect(ids(component.rows())).toEqual([1, 2, 3]);
		component.sort.set({active: 'timestamp', direction: 'asc'});
		expect(ids(component.rows())).toEqual([3, 1, 2]);

		component.setView('SOURCES');
		component.setStatusFilter('ALL');
		component.sort.set({active: 'document', direction: 'asc'});
		expect(ids(component.rows())).toEqual([11, 12]);
		component.setView('TRANSLATIONS');
		component.sort.set({active: 'languages', direction: 'desc'});
		expect(ids(component.rows())).toEqual([22, 21]);
	});

	it('ouvre un feedback, passe au précédent et au suivant, puis ferme le détail', () => {
		list().opened.emit(answers[1]);
		fixture.detectChanges();
		expect(detail().entry().id).toBe(2);
		expect(detail().position()).toBe(1);
		expect(detail().total()).toBe(2);

		detail().step.emit(1);
		expect(component.selected().id).toBe(1);
		detail().step.emit(1);
		expect(component.selected().id).toBe(1);

		detail().closed.emit();
		fixture.detectChanges();
		expect(detail()).toBeUndefined();
	});

	it('marque traité et enchaîne sur le feedback suivant à traiter', () => {
		list().opened.emit(answers[1]);
		fixture.detectChanges();

		detail().statusChange.emit('TREATED');
		fixture.detectChanges();

		expect(feedbackService.updateStatuses).toHaveBeenCalledWith('messages', [2], 'TREATED');
		expect(ids(component.rows())).toEqual([1]);
		expect(component.selected().id).toBe(1);
		expect(component.newByView().ANSWERS).toBe(1);

		component.changeStatus([answers[0]], 'TREATED');
		expect(component.selected()).toBeNull();
	});

	it('reprend en sens inverse quand le dernier feedback de la liste est traité', () => {
		list().opened.emit(answers[0]);
		component.changeStatus([component.selected()], 'OBSOLETE');

		expect(component.selected().id).toBe(2);
	});

	it('garde le détail ouvert quand le feedback reste dans la liste', () => {
		component.setStatusFilter('ALL');
		list().opened.emit(answers[0]);
		component.changeStatus([answers[0]], 'TREATED');

		expect(component.selected()).toEqual(expect.objectContaining({id: 1, status: 'TREATED'}));
	});

	it('change en lot le statut des sources et des traductions, sans appel inutile', () => {
		component.setView('SOURCES');
		component.setStatusFilter('ALL');
		list().statusChange.emit({entries: sources, status: 'TREATED'});
		expect(feedbackService.updateStatuses).toHaveBeenLastCalledWith('sources', [11, 12], 'TREATED');

		component.setView('TRANSLATIONS');
		component.changeStatus(translations, 'OBSOLETE');
		expect(feedbackService.updateStatuses).toHaveBeenLastCalledWith('messages', [21, 22], 'OBSOLETE');

		component.changeStatus([component.rows()[0]], 'OBSOLETE');
		expect(feedbackService.updateStatuses).toHaveBeenCalledTimes(2);
	});

	it('rétablit le statut et notifie si la mise à jour échoue', () => {
		feedbackService.updateStatuses.mockReturnValue(throwError(() => new Error('500')));
		list().opened.emit(answers[1]);

		component.changeStatus([answers[1], answers[0]], 'TREATED');

		expect(ids(component.rows())).toEqual([2, 1]);
		expect(component.selected().id).toBe(2);
		expect(notifications.error).toHaveBeenCalledWith('admin.feedback.status.error');
	});

	it('ne déplace pas le détail au retour d’un échec si l’utilisateur a navigué entre-temps', () => {
		const pending = new Subject<void>();
		feedbackService.updateStatuses.mockReturnValue(pending);
		list().opened.emit(answers[1]);
		component.changeStatus([answers[1]], 'TREATED');
		component.close();

		pending.error(new Error('500'));

		expect(component.selected()).toBeNull();
	});

	describe('changements concurrents sur un même feedback', () => {
		let first: Subject<void>;
		let second: Subject<void>;
		const status = (): FeedbackStatus => component.rows().find(entry => entry.id === 1).status;

		beforeEach(() => {
			first = new Subject<void>();
			second = new Subject<void>();
			feedbackService.updateStatuses.mockReturnValueOnce(first).mockReturnValueOnce(second);
			component.setStatusFilter('ALL');
			component.changeStatus([answers[0]], 'TREATED');
			component.changeStatus([component.rows().find(entry => entry.id === 1)], 'OBSOLETE');
		});

		it.each([
			[
				'dans l’ordre',
				(): void => {
					first.error(new Error('500'));
					second.error(new Error('500'));
				}
			],
			[
				'dans le désordre',
				(): void => {
					second.error(new Error('500'));
					first.error(new Error('500'));
				}
			]
		])('rétablit le statut confirmé quand les deux échouent %s', (_, fail) => {
			fail();
			expect(status()).toBe('NEW');
		});

		it('affiche le statut d’un changement antérieur confirmé après l’échec du plus récent', () => {
			second.error(new Error('500'));
			expect(status()).toBe('NEW');
			first.complete();
			expect(status()).toBe('TREATED');
		});

		it('rétablit le changement antérieur confirmé quand le plus récent échoue', () => {
			first.complete();
			expect(status()).toBe('OBSOLETE');
			second.error(new Error('500'));
			expect(status()).toBe('TREATED');
		});

		it('garde le plus récent quand les deux réussissent', () => {
			second.complete();
			first.complete();
			expect(status()).toBe('OBSOLETE');
		});
	});

	it('ne rouvre pas le détail d’une autre vue au retour d’un échec', () => {
		const pending = new Subject<void>();
		feedbackService.updateStatuses.mockReturnValue(pending);
		list().opened.emit(answers[1]);
		component.changeStatus([answers[1], answers[0]], 'TREATED');
		component.setView('SOURCES');

		pending.error(new Error('500'));

		expect(component.selectedId()).toBeNull();
	});

	it('envoie les changements de statut par lots de 500 et n’annule que le lot en échec', () => {
		answers = Array.from({length: 501}, (_, i) => aMessageFeedback({id: i + 1}));
		component.reload();
		feedbackService.updateStatuses.mockReturnValueOnce(of(undefined)).mockReturnValueOnce(throwError(() => new Error('400')));

		list().opened.emit(component.rows()[0]);
		component.changeStatus(component.rows(), 'TREATED');

		expect(feedbackService.updateStatuses.mock.calls.map(([, ids]) => ids.length)).toEqual([500, 1]);
		expect(ids(component.rows())).toEqual([501]);
		expect(component.selectedId()).toBeNull();
	});

	it('recharge la période et les compteurs à la demande', () => {
		component.reload();

		expect(feedbackService.listSourceFeedback).toHaveBeenCalledTimes(2);
		expect(feedbackService.refreshNewFeedbackCount).toHaveBeenCalled();
	});

	it('rétablit la période chargée quand le changement de période échoue', async () => {
		feedbackService.listSourceFeedback.mockReturnValueOnce(throwError(() => new Error('500')));

		component.setRange('7d');
		fixture.detectChanges();
		await fixture.whenStable();

		expect(component.range()).toBe('30d');
		expect(feedbackService.listSourceFeedback).toHaveBeenLastCalledWith('30d');
		expect(notifications.error).toHaveBeenCalledWith('admin.feedback.load.error');
	});

	it('notifie un échec de chargement et garde les données précédentes', () => {
		const pending = new Subject<ISourceFeedback[]>();
		feedbackService.listSourceFeedback.mockReturnValue(pending);
		component.reload();
		expect(component.loading()).toBe(true);

		pending.error(new Error('500'));

		expect(component.loading()).toBe(false);
		expect(notifications.error).toHaveBeenCalledWith('admin.feedback.load.error');
		expect(component.entries()).toHaveLength(3);
	});
});
