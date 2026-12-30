import {Injectable, computed, effect, inject, signal, untracked} from '@angular/core';
import {HttpErrorResponse} from '@angular/common/http';
import {Observable, Subscription, finalize} from 'rxjs';
import {v4 as uuidv4} from 'uuid';
import {DossierDocuments, InsuredPerson} from '../../shared/model/dossier';
import {DossierService} from '../../shared/services/dossier.service';
import {ChatConversationsStore} from '../chat-conversations.store';
import {ChatStore} from '../chat.store';

/** Erreur de lecture : service des dossiers indisponible (503) ou autre échec. */
export type DossierError = 'unavailable' | 'error';

/** Donnée chargée pour le dossier (personne, documents). */
export type Loadable<T> = {status: 'loading'} | {status: 'ready'; value: T} | {status: DossierError};

/** Volet affiché sur écran étroit en mode Dossier. */
export type DossierPane = 'documents' | 'chat';

const LOADING = {status: 'loading'} as const;

/**
 * Mode Dossier de la page de chat : une conversation à laquelle un NAVS est épinglé (`ChatTitle.navs`, seule source de
 * vérité) s'affiche en poste de travail (assuré, documents, chat secondaire). Ouverture d'un dossier dans une nouvelle
 * conversation, détachement, sortie ; la personne et les documents sont relus à chaque changement de dossier.
 */
@Injectable()
export class DossierStore {
	readonly conversationId = computed(() => this.conversations.current()?.conversationId ?? null);
	readonly navs = computed(() => (this.chat.canUseDossiers() ? (this.conversations.current()?.navs ?? null) : null));
	readonly active = computed(() => !!this.navs());
	readonly person = signal<Loadable<InsuredPerson | null>>(LOADING);
	readonly documents = signal<Loadable<DossierDocuments>>(LOADING);
	readonly opening = signal(false);
	/** Échec de l'ouverture : NAVS refusé par le backend (400), service indisponible, autre erreur. */
	readonly openError = signal<'invalid' | DossierError | null>(null);
	readonly pane = signal<DossierPane>('documents');
	private readonly conversations = inject(ChatConversationsStore);
	private readonly chat = inject(ChatStore);
	private readonly service = inject(DossierService);
	private requests = new Subscription();
	private openRequest?: Subscription;
	/** Volet à rétablir à la fermeture de la visionneuse (source ouverte depuis le chat sur écran étroit). */
	private paneBeforeViewer: DossierPane | null = null;
	/** Volet affiché au chargement du dossier : les documents, sauf après `attach` (la question en cours reste visible). */
	private paneOnLoad: DossierPane = 'documents';

	constructor() {
		effect(() => {
			const conversationId = this.conversationId();
			const navs = this.navs();
			untracked(() => this.load(conversationId, navs));
		});
	}

	/**
	 * Ouvre le dossier dans une nouvelle conversation, une fois le NAVS épinglé (accepté par le backend) ; `opened` : succès.
	 * La souscription rendue permet d'abandonner cette ouverture seulement (sans effet si une autre demande l'a remplacée).
	 */
	open(navs: string, opened?: () => void): Subscription {
		return this.pin(uuidv4(), navs, conversationId => {
			this.chat.newChat();
			this.conversations.ensureCurrent('', conversationId);
			opened?.();
		});
	}

	/**
	 * Épingle le dossier à la conversation courante, réservée dès la demande (une pièce jointe envoyée entre-temps s'y
	 * rattache) : la saisie en cours est conservée ; `attached` : succès, conversation toujours affichée.
	 */
	attach(navs: string, attached?: () => void): void {
		const conversationId = this.conversations.ensureCurrent('');
		this.pin(conversationId, navs, () => {
			// Conversation quittée entre-temps : le dossier lui reste attaché (historique), sans qu'elle redevienne courante.
			if (this.conversationId() !== conversationId) return;
			this.paneOnLoad = 'chat';
			attached?.();
		});
	}

	/** Retire le dossier : la conversation reste ouverte, en mode classique (échec : notification générique d'Oblique). */
	detach(): void {
		const conversationId = this.conversationId();
		if (!conversationId) return;
		this.service.unpin(conversationId).subscribe({
			next: () => this.conversations.setNavs(conversationId, null),
			error: () => undefined
		});
	}

	/** Quitte le dossier pour une nouvelle conversation (le dossier reste attaché à sa conversation, dans l'historique). */
	leave(): void {
		this.chat.newChat();
	}

	/**
	 * Visionneuse ouverte : elle s'affiche dans le volet des documents ; le volet d'origine est retenu (une source ouverte
	 * depuis la conversation, visionneuse déjà ouverte, y ramène aussi ; la navigation dans la visionneuse ne le change pas).
	 */
	viewerOpened(): void {
		if (this.paneBeforeViewer === null || this.pane() === 'chat') this.paneBeforeViewer = this.pane();
		this.pane.set('documents');
	}

	/** Visionneuse fermée : retour au volet d'origine (où le focus revient). */
	viewerClosed(): void {
		if (this.paneBeforeViewer) this.pane.set(this.paneBeforeViewer);
		this.paneBeforeViewer = null;
	}

	reload(): void {
		this.load(this.conversationId(), this.navs());
	}

	/** Épingle le NAVS ; accepté, `pinned` prépare l'affichage puis la conversation, si elle est courante, passe en mode Dossier. */
	private pin(conversationId: string, navs: string, pinned: (conversationId: string) => void): Subscription {
		this.openRequest?.unsubscribe();
		this.opening.set(true);
		this.openError.set(null);
		return (this.openRequest = this.service
			.pin(conversationId, navs)
			.pipe(finalize(() => this.opening.set(false)))
			.subscribe({
				next: dossier => {
					pinned(conversationId);
					this.conversations.setNavs(conversationId, dossier.navs);
				},
				error: error => this.openError.set(error instanceof HttpErrorResponse && error.status === 400 ? 'invalid' : errorOf(error))
			}));
	}

	private load(conversationId: string | null, navs: string | null): void {
		this.cancel();
		this.person.set(LOADING);
		this.documents.set(LOADING);
		this.pane.set(this.paneOnLoad);
		this.paneOnLoad = 'documents';
		this.paneBeforeViewer = null;
		if (!conversationId || !navs) return;
		this.track(this.service.person(conversationId), {
			next: ({person}) => this.person.set({status: 'ready', value: person}),
			error: error => this.failed(conversationId, error, this.person)
		});
		this.track(this.service.documents(conversationId), {
			next: documents => this.documents.set({status: 'ready', value: documents}),
			error: error => this.failed(conversationId, error, this.documents)
		});
	}

	/** Dossier retiré entre-temps (404) : retour au mode classique ; sinon, erreur de la partie concernée. */
	private failed(conversationId: string, error: unknown, target: {set: (value: {status: DossierError}) => void}): void {
		if (error instanceof HttpErrorResponse && error.status === 404) {
			this.conversations.setNavs(conversationId, null);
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
