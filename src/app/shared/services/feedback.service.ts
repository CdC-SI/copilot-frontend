import {Injectable, inject} from '@angular/core';
import {HttpClient, HttpParams} from '@angular/common/http';
import {ConfigurationService} from '../../core/app-configuration/configuration.service';
import {
	Feedback,
	FeedbackCategory,
	FeedbackNewCounts,
	FeedbackReportConfig,
	FeedbackStatus,
	FeedbackType,
	IMessageFeedback,
	ISourceFeedback,
	SourceFeedback
} from '../model/feedback';
import {TranslationFeedback} from '../model/translation-feedback';
import {BehaviorSubject, Observable} from 'rxjs';
import {map, tap} from 'rxjs/operators';

export type TimeRange = '7d' | '30d' | '90d' | 'all';

@Injectable({
	providedIn: 'root'
})
export class FeedbackService {
	/** Feedbacks NEW par vue, toutes dates confondues ; `null` avant le premier chargement. */
	public readonly newFeedbackCounts$ = new BehaviorSubject<FeedbackNewCounts | null>(null);
	/** Total des feedbacks NEW : pastille du panneau d'administration. */
	public readonly newFeedbackCount$ = this.newFeedbackCounts$.pipe(map(counts => counts?.total ?? 0));
	private readonly http = inject(HttpClient);
	private readonly config = inject(ConfigurationService);

	listMessageFeedback(
		range: TimeRange = '30d',
		includeDetails = true,
		status?: FeedbackStatus,
		category?: FeedbackCategory,
		type: FeedbackType = 'ANSWER'
	): Observable<IMessageFeedback[]> {
		let params = new HttpParams().set('range', range).set('type', type);
		if (includeDetails) params = params.set('includeDetails', 'true');
		if (status) params = params.set('status', status);
		if (category) params = params.set('category', category);
		return this.http.get<IMessageFeedback[]>(this.config.backendApi('/feedback/messages'), {params});
	}

	listSourceFeedback(range: TimeRange = '30d', status?: FeedbackStatus, category?: FeedbackCategory): Observable<ISourceFeedback[]> {
		let params = new HttpParams().set('range', range);
		if (status) params = params.set('status', status);
		if (category) params = params.set('category', category);
		return this.http.get<ISourceFeedback[]>(this.config.backendApi('/feedback/sources'), {params});
	}

	/** Change le statut de feedbacks en lot (tout ou rien, 500 au plus), sur des messages ou des sources. */
	public updateStatuses(target: 'messages' | 'sources', ids: number[], status: FeedbackStatus): Observable<void> {
		return this.http.patch<void>(this.config.backendApi(`/feedback/${target}/status`), {ids, status}).pipe(tap(() => this.refreshNewFeedbackCount()));
	}

	/** Recharge les compteurs de feedbacks NEW (pastille et vues de l'administration). */
	public refreshNewFeedbackCount(): void {
		this.http.get<FeedbackNewCounts>(this.config.backendApi('/feedback/new-count')).subscribe({
			next: counts => this.newFeedbackCounts$.next(counts),
			error: () => {
				/* non bloquant : les compteurs précédents restent affichés */
			}
		});
	}

	public sendAnswerFeedback(feedback: Feedback) {
		return this.http.post<void>(this.config.backendApi('/conversations/feedbacks?type=answer'), feedback);
	}

	public sendSourceFeedback(feedback: SourceFeedback) {
		return this.http.post<void>(this.config.backendApi('/conversations/feedbacks?type=source'), feedback);
	}

	/** Feedback sur une traduction de zia-translation : une ligne par passage ; sans passage, remplace le précédent. */
	public sendTranslationFeedback(feedback: TranslationFeedback) {
		return this.http.post<void>(this.config.backendApi('/conversations/feedbacks?type=translation'), feedback);
	}

	getReportConfig(): Observable<FeedbackReportConfig> {
		return this.http.get<FeedbackReportConfig>(this.config.backendApi('/feedback/report-config'));
	}

	updateReportConfig(reportConfig: FeedbackReportConfig): Observable<FeedbackReportConfig> {
		return this.http.put<FeedbackReportConfig>(this.config.backendApi('/feedback/report-config'), reportConfig);
	}

	/** NEW: fetch existing feedbacks for the current user, for one answer */
	public getMySourceFeedbacks(conversationId: string, answerId: string): Observable<SourceFeedback[]> {
		const params = new HttpParams().set('type', 'source').set('conversationId', conversationId).set('messageId', answerId);

		// Expected response: [{ documentId, isPositive, comment? }, ...]
		return this.http.get<SourceFeedback[]>(this.config.backendApi('/conversations/feedbacks'), {params});
	}
}
