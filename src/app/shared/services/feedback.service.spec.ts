import {HttpTestingController} from '@angular/common/http/testing';
import {TestBed} from '@angular/core/testing';
import {TEST_API, provideApiTesting} from '../../../testing/angular';
import {FeedbackService} from './feedback.service';
import {FeedbackNewCounts} from '../model/feedback';
import {TranslationFeedback} from '../model/translation-feedback';

describe('FeedbackService', () => {
	let service: FeedbackService;
	let http: HttpTestingController;

	beforeEach(() => {
		TestBed.configureTestingModule({providers: provideApiTesting()});
		service = TestBed.inject(FeedbackService);
		http = TestBed.inject(HttpTestingController);
	});

	afterEach(() => http.verify());

	describe('listes', () => {
		it('demandent les détails des messages par défaut', () => {
			service.listMessageFeedback().subscribe();

			http.expectOne(`${TEST_API}/feedback/messages?range=30d&type=ANSWER&includeDetails=true`).flush([]);
		});

		it('filtrent les messages par statut et catégorie, sans détails', () => {
			service.listMessageFeedback('7d', false, 'NEW', 'WRONG' as never).subscribe();

			http.expectOne(`${TEST_API}/feedback/messages?range=7d&type=ANSWER&status=NEW&category=WRONG`).flush([]);
		});

		it('filtrent les sources par statut et catégorie', () => {
			service.listSourceFeedback('all', 'DONE' as never, 'OUTDATED' as never).subscribe();

			http.expectOne(`${TEST_API}/feedback/sources?range=all&status=DONE&category=OUTDATED`).flush([]);
		});

		it('listent les sources sans filtre', () => {
			service.listSourceFeedback().subscribe();

			http.expectOne(`${TEST_API}/feedback/sources?range=30d`).flush([]);
		});
	});

	describe('compteurs des nouveaux retours', () => {
		const counts: FeedbackNewCounts = {answers: 2, passages: 1, translations: 1, sources: 2, total: 6};
		const total = (): number | undefined => {
			let value: number | undefined;
			service.newFeedbackCount$.subscribe(count => (value = count)).unsubscribe();
			return value;
		};

		it('lit les compteurs par vue et en expose le total', () => {
			expect(total()).toBe(0);

			service.refreshNewFeedbackCount();
			http.expectOne(`${TEST_API}/feedback/new-count`).flush(counts);

			expect(service.newFeedbackCounts$.getValue()).toEqual(counts);
			expect(total()).toBe(6);
		});

		it('garde les compteurs précédents en cas d’échec', () => {
			service.newFeedbackCounts$.next(counts);

			service.refreshNewFeedbackCount();
			http.expectOne(`${TEST_API}/feedback/new-count`).flush(null, {status: 500, statusText: 'KO'});

			expect(total()).toBe(6);
		});

		it.each(['messages', 'sources'] as const)('sont rafraîchis après un changement de statut en lot (%s)', target => {
			service.updateStatuses(target, [1, 2], 'TREATED').subscribe();

			const request = http.expectOne(`${TEST_API}/feedback/${target}/status`);
			expect(request.request.method).toBe('PATCH');
			expect(request.request.body).toEqual({ids: [1, 2], status: 'TREATED'});
			request.flush(null);
			http.expectOne(`${TEST_API}/feedback/new-count`).flush({...counts, total: 1});

			expect(total()).toBe(1);
		});
	});

	it('envoie les retours sur une réponse et sur une source', () => {
		service.sendAnswerFeedback({} as never).subscribe();
		service.sendSourceFeedback({} as never).subscribe();

		expect(http.expectOne(`${TEST_API}/conversations/feedbacks?type=answer`).request.method).toBe('POST');
		expect(http.expectOne(`${TEST_API}/conversations/feedbacks?type=source`).request.method).toBe('POST');
	});

	it('envoie une correction de traduction', () => {
		const feedback: TranslationFeedback = {
			conversationId: 'c1',
			messageId: 'm1',
			translationIndex: 0,
			isPositive: false,
			errorType: 'TERMINOLOGY',
			segment: 'indemnité',
			segmentOffset: 3
		};
		service.sendTranslationFeedback(feedback).subscribe();

		const request = http.expectOne(`${TEST_API}/conversations/feedbacks?type=translation`);
		expect(request.request.method).toBe('POST');
		expect(request.request.body).toEqual(feedback);
	});

	it('lit et met à jour la configuration du rapport', () => {
		service.getReportConfig().subscribe();
		service.updateReportConfig({} as never).subscribe();

		const [read, update] = http.match(`${TEST_API}/feedback/report-config`);
		expect(read.request.method).toBe('GET');
		expect(update.request.method).toBe('PUT');
	});

	it('lit mes retours sur les sources d’une réponse', () => {
		service.getMySourceFeedbacks('c1', 'm1').subscribe();

		http.expectOne(`${TEST_API}/conversations/feedbacks?type=source&conversationId=c1&messageId=m1`).flush([]);
	});
});
