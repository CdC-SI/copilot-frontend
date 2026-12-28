import {HttpTestingController} from '@angular/common/http/testing';
import {TestBed} from '@angular/core/testing';
import {Observable} from 'rxjs';
import {TEST_API, provideApiTesting} from '../../../testing/angular';
import {FeedbackService} from './feedback.service';
import {IFeedbackStats} from '../model/feedback';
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

	it('lit les statistiques sur 30 jours par défaut', () => {
		service.stats().subscribe();

		http.expectOne(`${TEST_API}/feedback/stats?range=30d&type=ANSWER`).flush({});
	});

	it('lit les statistiques des traductions', () => {
		service.stats('7d', 'TRANSLATION').subscribe();

		http.expectOne(`${TEST_API}/feedback/stats?range=7d&type=TRANSLATION`).flush({});
	});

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

	describe('compteur des nouveaux retours', () => {
		type ByStatus = IFeedbackStats['byStatus'];
		const flushStats = (answers: ByStatus, translations: ByStatus) => {
			http.expectOne(`${TEST_API}/feedback/stats?range=all&type=ANSWER`).flush({byStatus: answers});
			http.expectOne(`${TEST_API}/feedback/stats?range=all&type=TRANSLATION`).flush({byStatus: translations});
		};
		const flushNew = (answers: number, translations = 0) => flushStats([{status: 'NEW', count: answers}], [{status: 'NEW', count: translations}]);

		it('additionne les réponses (sources incluses) et les traductions', () => {
			service.refreshNewFeedbackCount();
			flushNew(5, 1);

			expect(service.newFeedbackCount$.getValue()).toBe(6);
		});

		it('ignore les autres statuts et vaut 0 sans nouveau retour', () => {
			service.newFeedbackCount$.next(4);

			service.refreshNewFeedbackCount();
			flushStats(
				[
					{status: 'TREATED', count: 3},
					{status: 'OBSOLETE', count: 2}
				],
				[]
			);

			expect(service.newFeedbackCount$.getValue()).toBe(0);
		});

		it('garde la valeur précédente en cas d’échec', () => {
			service.newFeedbackCount$.next(4);

			service.refreshNewFeedbackCount();
			http.expectOne(`${TEST_API}/feedback/stats?range=all&type=ANSWER`).flush(null, {status: 500, statusText: 'KO'});
			http.expectOne(`${TEST_API}/feedback/stats?range=all&type=TRANSLATION`);

			expect(service.newFeedbackCount$.getValue()).toBe(4);
		});

		it.each<[string, (s: FeedbackService) => Observable<unknown>]>([
			['messages', (s: FeedbackService) => s.updateMessageFeedbackStatus(1, 'DONE' as never)],
			['sources', (s: FeedbackService) => s.updateSourceFeedbackStatus(1, 'DONE' as never)]
		])('est rafraîchi après un changement de statut (%s)', (kind, update) => {
			update(service).subscribe();

			const request = http.expectOne(`${TEST_API}/feedback/${kind}/1/status`);
			expect(request.request.method).toBe('PATCH');
			expect(request.request.body).toEqual({status: 'DONE'});
			request.flush({});
			flushNew(1);

			expect(service.newFeedbackCount$.getValue()).toBe(1);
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
