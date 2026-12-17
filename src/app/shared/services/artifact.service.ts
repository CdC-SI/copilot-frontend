import {HttpClient} from '@angular/common/http';
import {Injectable, inject} from '@angular/core';
import {ObHttpApiInterceptorEvents} from '@oblique/oblique';
import {Observable, defer} from 'rxjs';
import {ConfigurationService} from '../../core/app-configuration/configuration.service';
import {Artifact, ArtifactFormat} from '../model/artifact';

/**
 * Artefacts d'une conversation (F4, `/api/conversations/{id}/artifacts`). La liste est rechargée en arrière-plan
 * (ouverture d'une conversation, outil de ZIA) : pas de notification générique en cas d'échec.
 */
@Injectable({
	providedIn: 'root'
})
export class ArtifactService {
	private readonly config = inject(ConfigurationService);
	private readonly http = inject(HttpClient);
	private readonly interceptorEvents = inject(ObHttpApiInterceptorEvents);

	/** Documents de la conversation, sans leur contenu. */
	list(conversationId: string): Observable<Artifact[]> {
		return defer(() => {
			this.interceptorEvents.deactivateNotificationOnNextAPICalls(1);
			return this.http.get<Artifact[]>(this.url(conversationId));
		});
	}

	get(conversationId: string, id: string): Observable<Artifact> {
		return this.http.get<Artifact>(this.url(conversationId, id));
	}

	update(conversationId: string, id: string, changes: {title?: string; content?: string}): Observable<Artifact> {
		return this.http.put<Artifact>(this.url(conversationId, id), changes);
	}

	export(conversationId: string, id: string, format: ArtifactFormat): Observable<Blob> {
		return this.http.get(`${this.url(conversationId, id)}/export`, {params: {format}, responseType: 'blob'});
	}

	/**
	 * Aperçu PNG d'une diapositive (à partir de 1). Le navigateur revalide sa copie (`ETag`) ; un échec est signalé dans
	 * la visionneuse, sans notification générique.
	 */
	slide(conversationId: string, id: string, number: number): Observable<Blob> {
		return defer(() => {
			this.interceptorEvents.deactivateNotificationOnNextAPICalls(1);
			return this.http.get(`${this.url(conversationId, id)}/slides/${number}`, {responseType: 'blob'});
		});
	}

	private url(conversationId: string, id?: string): string {
		const base = `/conversations/${encodeURIComponent(conversationId)}/artifacts`;
		return this.config.backendApi(id ? `${base}/${encodeURIComponent(id)}` : base);
	}
}
