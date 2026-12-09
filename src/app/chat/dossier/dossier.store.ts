import {Injectable, computed, effect, inject, signal, untracked} from '@angular/core';
import {HttpErrorResponse} from '@angular/common/http';
import {Observable, Subscription, finalize} from 'rxjs';
import {DossierDocuments, InsuredPerson} from '../../shared/model/dossier';
import {DossierService} from '../../shared/services/dossier.service';
import {ChatConversationsStore} from '../chat-conversations.store';

/** Erreur affichée par le panneau : service des dossiers indisponible (503) ou autre échec. */
export type DossierError = 'unavailable' | 'error';

/** Donnée chargée pour le dossier (personne, documents). */
export type Loadable<T> = {status: 'loading'} | {status: 'ready'; value: T} | {status: DossierError};

/** État du dossier : `none` (saisie du NAVS), `pinned` (personne et documents), ou erreur de lecture. */
export type DossierStatus = 'loading' | 'none' | 'pinned' | DossierError;

const LOADING = {status: 'loading'} as const;

/**
 * Panneau « Dossier » de la conversation courante, fourni par la page de chat : ouverture, NAVS épinglé (lecture,
 * épinglage, retrait), personne et documents. Le dossier est relu à l'ouverture du panneau et au changement de
 * conversation.
 */
@Injectable()
export class DossierStore {
	readonly isOpen = computed(() => this.opened());
	readonly status = signal<DossierStatus>('loading');
	readonly navs = signal<string | null>(null);
	readonly person = signal<Loadable<InsuredPerson | null>>(LOADING);
	readonly documents = signal<Loadable<DossierDocuments>>(LOADING);
	readonly saving = signal(false);
	/** Échec de l'épinglage : NAVS refusé par le backend (400), service indisponible, autre erreur. */
	readonly saveError = signal<'invalid' | DossierError | null>(null);
	readonly conversationId = computed(() => this.conversations.current()?.conversationId ?? null);
	private readonly opened = signal(false);
	private readonly conversations = inject(ChatConversationsStore);
	private readonly service = inject(DossierService);
	/** Conversation dont le dossier est affiché (`undefined` : panneau fermé, à relire à l'ouverture). */
	private loadedFor: string | null | undefined;
	private requests = new Subscription();
	private returnFocus?: HTMLElement;

	constructor() {
		effect(() => {
			const open = this.opened();
			const conversationId = this.conversationId();
			untracked(() => {
				if (open && conversationId !== this.loadedFor) this.load(conversationId);
			});
		});
	}

	toggle(): void {
		if (this.opened()) this.close();
		else this.open();
	}

	open(): void {
		const active = document.activeElement;
		this.returnFocus = active instanceof HTMLElement && active !== document.body ? active : undefined;
		this.opened.set(true);
	}

	/** Ferme le panneau et rend le focus à son déclencheur (`restoreFocus` : faux si le focus va ailleurs). */
	close(restoreFocus = true): void {
		if (!this.opened()) return;
		this.opened.set(false);
		this.cancel();
		this.loadedFor = undefined;
		const element = this.returnFocus;
		this.returnFocus = undefined;
		if (restoreFocus && element?.isConnected) setTimeout(() => element.focus());
	}

	reload(): void {
		this.load(this.conversationId());
	}

	/** Épingle le NAVS à la conversation (créée si besoin), puis charge la personne et les documents. */
	pin(navs: string): void {
		const conversationId = this.conversations.ensureCurrent('');
		this.cancel();
		this.loadedFor = conversationId;
		this.saving.set(true);
		this.saveError.set(null);
		// `finalize` : aussi à l'annulation (fermeture du panneau, changement de conversation).
		this.track(this.service.pin(conversationId, navs).pipe(finalize(() => this.saving.set(false))), {
			next: dossier => this.showDossier(conversationId, dossier.navs),
			error: error => {
				this.saveError.set(error instanceof HttpErrorResponse && error.status === 400 ? 'invalid' : errorOf(error));
			}
		});
	}

	/** Retire le dossier de la conversation : retour à la saisie du NAVS (échec : notification générique d'Oblique, dossier relu). */
	unpin(): void {
		const conversationId = this.conversationId();
		if (!conversationId) return;
		this.cancel();
		this.track(this.service.unpin(conversationId), {next: () => this.showNone(), error: () => this.load(conversationId)});
	}

	private load(conversationId: string | null): void {
		this.cancel();
		this.loadedFor = conversationId;
		this.saveError.set(null);
		if (!conversationId) {
			this.showNone();
			return;
		}
		this.status.set('loading');
		this.track(this.service.get(conversationId), {
			next: dossier => (dossier ? this.showDossier(conversationId, dossier.navs) : this.showNone()),
			error: error => this.status.set(errorOf(error))
		});
	}

	private showDossier(conversationId: string, navs: string): void {
		this.navs.set(navs);
		this.status.set('pinned');
		this.person.set(LOADING);
		this.documents.set(LOADING);
		this.track(this.service.person(conversationId), {
			next: ({person}) => this.person.set({status: 'ready', value: person}),
			error: error => this.failed(error, this.person)
		});
		this.track(this.service.documents(conversationId), {
			next: documents => this.documents.set({status: 'ready', value: documents}),
			error: error => this.failed(error, this.documents)
		});
	}

	private showNone(): void {
		this.navs.set(null);
		this.status.set('none');
	}

	/** Dossier retiré entre-temps (404) : retour à la saisie ; sinon, erreur de la partie concernée. */
	private failed(error: unknown, target: {set: (value: {status: DossierError}) => void}): void {
		if (error instanceof HttpErrorResponse && error.status === 404) {
			this.cancel();
			this.showNone();
		} else {
			target.set({status: errorOf(error)});
		}
	}

	private track<T>(request: Observable<T>, observer: {next: (value: T) => void; error: (error: unknown) => void}): void {
		this.requests.add(request.subscribe(observer));
	}

	private cancel(): void {
		this.requests.unsubscribe();
		this.requests = new Subscription();
	}
}

function errorOf(error: unknown): DossierError {
	return error instanceof HttpErrorResponse && error.status === 503 ? 'unavailable' : 'error';
}
