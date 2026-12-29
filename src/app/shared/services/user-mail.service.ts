import {HttpClient} from '@angular/common/http';
import {Injectable, inject} from '@angular/core';
import {ObHttpApiInterceptorEvents} from '@oblique/oblique';
import {Observable, Subject, defer, tap} from 'rxjs';
import {ConfigurationService} from '../../core/app-configuration/configuration.service';
import {UserEmailStatus} from '../model/user-email';

/**
 * Adresse e-mail de l'utilisateur (F25a) : lecture, demande d'un code de validation, validation. Les erreurs sont
 * affichées par le dialogue « Mon adresse e-mail » : pas de notification générique d'Oblique.
 */
@Injectable({providedIn: 'root'})
export class UserMailService {
	/** Statut après une demande de code ou une validation, quel que soit le dialogue (en-tête, carte de mail). */
	readonly statusChanges: Observable<UserEmailStatus>;
	private readonly config = inject(ConfigurationService);
	private readonly http = inject(HttpClient);
	private readonly interceptorEvents = inject(ObHttpApiInterceptorEvents);
	private readonly changes = new Subject<UserEmailStatus>();

	constructor() {
		this.statusChanges = this.changes.asObservable();
	}

	status(): Observable<UserEmailStatus> {
		return this.withoutNotification(() => this.http.get<UserEmailStatus>(this.url()));
	}

	/** Envoie un code de validation à `email` (l'adresse validée jusque-là est retirée). */
	requestCode(email: string): Observable<UserEmailStatus> {
		return this.withoutNotification(() => this.http.post<UserEmailStatus>(this.url(), {email})).pipe(tap(status => this.changes.next(status)));
	}

	verify(code: string): Observable<UserEmailStatus> {
		return this.withoutNotification(() => this.http.post<UserEmailStatus>(this.url('/verify'), {code})).pipe(tap(status => this.changes.next(status)));
	}

	private url(suffix = ''): string {
		return this.config.backendApi(`/users/me/email${suffix}`);
	}

	private withoutNotification<T>(request: () => Observable<T>): Observable<T> {
		return defer(() => {
			this.interceptorEvents.deactivateNotificationOnNextAPICalls(1);
			return request();
		});
	}
}
