import {HttpClient} from '@angular/common/http';
import {Injectable, inject} from '@angular/core';
import {ObHttpApiInterceptorEvents} from '@oblique/oblique';
import {Observable, defer} from 'rxjs';
import {ConfigurationService} from '../../core/app-configuration/configuration.service';
import {Dossier, DossierDocuments, InsuredPerson} from '../model/dossier';

/**
 * Dossier d'un assuré épinglé à une conversation (`/api/conversations/{id}/dossier`). Les erreurs de lecture (pas de
 * dossier : 404, service des dossiers indisponible : 503, NAVS refusé : 400) sont affichées par le panneau « Dossier » :
 * la notification générique d'Oblique est désactivée pour ces appels (pas pour le retrait).
 */
@Injectable({
	providedIn: 'root'
})
export class DossierService {
	private readonly config = inject(ConfigurationService);
	private readonly http = inject(HttpClient);
	private readonly interceptorEvents = inject(ObHttpApiInterceptorEvents);

	/** Dossier épinglé, `null` sans dossier (204). */
	get(conversationId: string): Observable<Dossier | null> {
		return this.withoutNotification(() => this.http.get<Dossier | null>(this.url(conversationId)));
	}

	pin(conversationId: string, navs: string): Observable<Dossier> {
		return this.withoutNotification(() => this.http.put<Dossier>(this.url(conversationId), {navs}));
	}

	unpin(conversationId: string): Observable<void> {
		return this.http.delete<void>(this.url(conversationId));
	}

	person(conversationId: string): Observable<{person: InsuredPerson | null}> {
		return this.withoutNotification(() => this.http.get<{person: InsuredPerson | null}>(`${this.url(conversationId)}/person`));
	}

	documents(conversationId: string): Observable<DossierDocuments> {
		return this.withoutNotification(() => this.http.get<DossierDocuments>(`${this.url(conversationId)}/documents`));
	}

	file(conversationId: string, externalId: string): Observable<Blob> {
		return this.withoutNotification(() =>
			this.http.get(`${this.url(conversationId)}/documents/${encodeURIComponent(externalId)}/file`, {responseType: 'blob'})
		);
	}

	private url(conversationId: string): string {
		return this.config.backendApi(`/conversations/${encodeURIComponent(conversationId)}/dossier`);
	}

	private withoutNotification<T>(request: () => Observable<T>): Observable<T> {
		return defer(() => {
			this.interceptorEvents.deactivateNotificationOnNextAPICalls(1);
			return request();
		});
	}
}
