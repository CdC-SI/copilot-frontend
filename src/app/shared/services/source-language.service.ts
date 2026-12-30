import {HttpClient} from '@angular/common/http';
import {Injectable, inject} from '@angular/core';
import {ObHttpApiInterceptorEvents} from '@oblique/oblique';
import {Observable, defer} from 'rxjs';
import {ConfigurationService} from '../../core/app-configuration/configuration.service';
import {SourceLanguage, SourceLanguageChanges} from '../model/source-language';

/** Langues sources de traduction validées (F29, `/api/translation/source-languages`) : lecture par tous, gestion par les administrateurs. */
@Injectable({providedIn: 'root'})
export class SourceLanguageService {
	private readonly config = inject(ConfigurationService);
	private readonly http = inject(HttpClient);
	private readonly interceptorEvents = inject(ObHttpApiInterceptorEvents);

	/** Langues triées par code. @param silent lecture informative (aide) : pas de notification en cas d'échec. */
	getAll(silent = false): Observable<SourceLanguage[]> {
		return defer(() => {
			if (silent) this.interceptorEvents.deactivateNotificationOnNextAPICalls(1);
			return this.http.get<SourceLanguage[]>(this.url());
		});
	}

	create(language: SourceLanguage): Observable<SourceLanguage> {
		return this.http.post<SourceLanguage>(this.url(), language);
	}

	update(code: string, changes: SourceLanguageChanges): Observable<SourceLanguage> {
		return this.http.put<SourceLanguage>(this.url(code), changes);
	}

	delete(code: string): Observable<void> {
		return this.http.delete<void>(this.url(code));
	}

	private url(code?: string): string {
		const base = '/translation/source-languages';
		return this.config.backendApi(code ? `${base}/${encodeURIComponent(code)}` : base);
	}
}
