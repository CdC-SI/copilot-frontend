import {DOCUMENT, Injectable, inject} from '@angular/core';
import {ObNotificationService, WINDOW} from '@oblique/oblique';
import {LocationStrategy} from '@angular/common';
import {EnvironmentService, LocalStorageService} from '@zas-design-system/zas-design-system';
import {BehaviorSubject, EMPTY, Observable, catchError, mergeMap, of} from 'rxjs';
import {HttpClient, HttpErrorResponse, HttpParams, HttpStatusCode} from '@angular/common/http';
import {IUser, Role, UserStatus} from '../model/user';

/** Applications dont les rôles sont conservés dans le jeton Blue : ZIA et Gaime (dossiers des assurés, F9g). */
export const FULLTOKEN_FILTERING_APPLICATIONS = ['ZAS_877_ZIA', 'ZAS_840_Gaime'];

@Injectable({providedIn: 'root'})
export class AuthenticationServiceV2 {
	readonly $authenticatedUser: BehaviorSubject<IUser> = new BehaviorSubject<IUser>(null);
	/** Indicateur partagé entre onglets pour détecter une déconnexion faite dans un autre onglet. */
	private static readonly CONNECTED_KEY = 'zia-connected';
	private _jwtToken: string | null = null;
	private readonly localStorageService = inject(LocalStorageService);
	private readonly locationStrategy = inject(LocationStrategy);
	private readonly environmentService = inject(EnvironmentService);
	private readonly http = inject(HttpClient);
	private readonly notification = inject(ObNotificationService);
	private readonly window = inject<Window>(WINDOW);
	private readonly document = inject<Document>(DOCUMENT);

	constructor() {
		this.localStorageService.initData();
	}

	get jwtToken(): string | null {
		return this._jwtToken;
	}

	set jwtToken(value: string | null) {
		this._jwtToken = value;
	}

	isConnected(): boolean {
		return this.window.localStorage.getItem(AuthenticationServiceV2.CONNECTED_KEY) !== 'false';
	}

	/**
	 * Login case on app startup, we have a token
	 */
	login(): void {
		const match: RegExpExecArray | null = /[?&]ACCESS_TOKEN/.exec(this.window.location.search);
		/*
		 * No token on startup, redirect to /v2/authenticate
		 */
		if (!match) {
			const defaultUrl = `${this.environmentService.current?.gatewayUrl}/v2/authenticate-eiam?redirect=${this.window.location.href}`;
			this.window.location.replace(defaultUrl);
		}
	}

	/**
	 * Logout and do a redirect
	 */
	logout(redirect?: string): void {
		this.jwtToken = null;
		this.setConnected(false);

		// If redirect is undefined we redirect to the root of the application
		if (!redirect) {
			redirect = `${this.window.location.origin}${this.locationStrategy.getBaseHref()}`;
		}

		this.window.location.replace(`${this.environmentService.current?.gatewayUrl}/v2/logout?redirect=${redirect}`);
	}

	getFullToken(): Observable<string> {
		let params = new HttpParams();
		FULLTOKEN_FILTERING_APPLICATIONS.forEach(application => {
			params = params.append('filtering', application);
		});

		return this.http
			.get<string>(`${this.environmentService.current?.gatewayUrl}/v2/fulltoken`, {
				withCredentials: true,
				params
			})
			.pipe(
				mergeMap(token => {
					this.jwtToken = token;
					this.setConnected(true);
					const uri = this.window.location.toString();
					if (uri.indexOf('?') > 0) {
						this.window.history.replaceState({}, this.document.title, cleanUri(uri));
					}
					return of(token);
				}),
				catchError((err: unknown) => {
					if (err instanceof HttpErrorResponse) {
						if (err.status === HttpStatusCode.Unauthorized) {
							this.notification.error('i18n.authentication.silent-auth.fail');
						} else {
							this.notification.error('i18n.oblique.http.error.general');
						}
					} else {
						this.notification.error('i18n.oblique.http.error.general');
					}
					return EMPTY;
				})
			);
	}

	hasAdminRole(): boolean {
		return this.$authenticatedUser.getValue()?.roles.includes(Role.ADMIN);
	}

	hasExpertRole(): boolean {
		return this.$authenticatedUser.getValue()?.roles.includes(Role.EXPERT) || this.hasAdminRole();
	}

	hasTranslatorRole() {
		return this.$authenticatedUser.getValue()?.roles.includes(Role.TRANSLATOR) || this.hasAdminRole();
	}

	isRegistered() {
		return this.$authenticatedUser.getValue()?.status === UserStatus.ACTIVE;
	}

	userStatus() {
		const user = this.$authenticatedUser.getValue();
		if (user) {
			return user.status;
		}
		return null;
	}

	displayName() {
		const user = this.$authenticatedUser.getValue();
		if (user?.firstName && user?.lastName) {
			return `${user.firstName} ${user.lastName}`;
		}
		return '';
	}

	username() {
		const user = this.$authenticatedUser.getValue();
		if (user) {
			return user.username;
		}
		return '';
	}

	private setConnected(connected: boolean): void {
		this.window.localStorage.setItem(AuthenticationServiceV2.CONNECTED_KEY, String(connected));
	}
}

export function cleanUri(uri: string): string {
	if (uri) {
		const questionMarkIndex = uri.indexOf('?');
		if (questionMarkIndex > 0) return uri.substring(0, questionMarkIndex);
	}
	return uri;
}
