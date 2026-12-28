import {HttpClient} from '@angular/common/http';
import {Injectable, inject} from '@angular/core';
import {ObHttpApiInterceptorEvents} from '@oblique/oblique';
import {Observable, defer} from 'rxjs';
import {ConfigurationService} from '../../core/app-configuration/configuration.service';
import {UserEmailStatus} from '../model/user-email';

/**
 * Adresse e-mail de l'utilisateur (F25a) : lecture, demande d'un code de validation, validation. Les erreurs sont
 * affichées par le dialogue « Mon adresse e-mail » : pas de notification générique d'Oblique.
 */
@Injectable({providedIn: 'root'})
export class UserMailService {
	private readonly config = inject(ConfigurationService);
	private readonly http = inject(HttpClient);
	private readonly interceptorEvents = inject(ObHttpApiInterceptorEvents);

	status(): Observable<UserEmailStatus> {
		return this.withoutNotification(() => this.http.get<UserEmailStatus>(this.url()));
	}

	/** Envoie un code de validation à `email` (l'adresse validée jusque-là est retirée). */
	requestCode(email: string): Observable<UserEmailStatus> {
		return this.withoutNotification(() => this.http.post<UserEmailStatus>(this.url(), {email}));
	}

	verify(code: string): Observable<UserEmailStatus> {
		return this.withoutNotification(() => this.http.post<UserEmailStatus>(this.url('/verify'), {code}));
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
