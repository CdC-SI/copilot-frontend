import {HttpClient} from '@angular/common/http';
import {Injectable, inject} from '@angular/core';
import {ObHttpApiInterceptorEvents} from '@oblique/oblique';
import {Observable, Subject, defer} from 'rxjs';
import {ConfigurationService} from '../../core/app-configuration/configuration.service';
import {BackgroundTask} from '../model/task';

/**
 * « Mes tâches » (F8, `/api/tasks`). Les appels de fond (`unseen()` au démarrage, `list(true)` pendant le suivi d'un lancement, `markSeen()`) ne
 * déclenchent pas la notification générique d'Oblique en cas d'échec : le polling réessaie au passage suivant.
 */
@Injectable({
	providedIn: 'root'
})
export class TaskService {
	private readonly launchedSubject = new Subject<void>();
	private readonly finishedSubject = new Subject<BackgroundTask>();
	private readonly config = inject(ConfigurationService);
	private readonly http = inject(HttpClient);
	private readonly interceptorEvents = inject(ObHttpApiInterceptorEvents);

	/** Une tâche vient d'être lancée : « Mes tâches » suit la liste jusqu'à la fin des tâches en cours (durée bornée). */
	launched(): void {
		this.launchedSubject.next();
	}

	/** Tâches lancées pendant la session (cf. `launched()`). */
	launches(): Observable<void> {
		return this.launchedSubject.asObservable();
	}

	/** Tâche terminée pendant le suivi (notifiée par « Mes tâches ») : la page concernée peut se mettre à jour. */
	finished(task: BackgroundTask): void {
		this.finishedSubject.next(task);
	}

	/** Tâches terminées pendant la session (cf. `finished()`). */
	completions(): Observable<BackgroundTask> {
		return this.finishedSubject.asObservable();
	}

	/** @param silent rechargement de fond : pas de notification en cas d'échec. */
	list(silent = false): Observable<BackgroundTask[]> {
		const request = (): Observable<BackgroundTask[]> => this.http.get<BackgroundTask[]>(this.config.backendApi('/tasks'));
		return silent ? this.withoutNotification(request) : request();
	}

	/** Tâches terminées pas encore vues. */
	unseen(): Observable<BackgroundTask[]> {
		return this.withoutNotification(() => this.http.get<BackgroundTask[]>(this.config.backendApi('/tasks'), {params: {unseen: true}}));
	}

	/** Détail, avec le résultat. */
	get(id: string): Observable<BackgroundTask> {
		return this.http.get<BackgroundTask>(this.config.backendApi(`/tasks/${encodeURIComponent(id)}`));
	}

	cancel(id: string): Observable<BackgroundTask> {
		return this.http.post<BackgroundTask>(this.url(id, 'cancel'), null);
	}

	retry(id: string): Observable<BackgroundTask> {
		return this.http.post<BackgroundTask>(this.url(id, 'retry'), null);
	}

	markSeen(id: string): Observable<void> {
		return this.withoutNotification(() => this.http.post<void>(this.url(id, 'seen'), null));
	}

	private url(id: string, action: string): string {
		return this.config.backendApi(`/tasks/${encodeURIComponent(id)}/${action}`);
	}

	private withoutNotification<T>(request: () => Observable<T>): Observable<T> {
		return defer(() => {
			this.interceptorEvents.deactivateNotificationOnNextAPICalls(1);
			return request();
		});
	}
}
