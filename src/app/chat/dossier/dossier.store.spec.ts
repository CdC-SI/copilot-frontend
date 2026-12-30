import {HttpErrorResponse} from '@angular/common/http';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Subject, of, throwError} from 'rxjs';
import {DossierDocuments, InsuredPerson} from '../../shared/model/dossier';
import {DossierService} from '../../shared/services/dossier.service';
import {ChatConversationsStore} from '../chat-conversations.store';
import {ChatStore} from '../chat.store';
import {DossierStore} from './dossier.store';

const httpError = (status: number): HttpErrorResponse => new HttpErrorResponse({status});
const NAVS = '756.1234.5678.97';
const person: InsuredPerson = {
	navs: '7561234567897',
	lastName: 'Muster',
	firstName: 'Anna',
	birthDate: '1980-02-01',
	sex: 'F',
	nationality: 'CH',
	navsActive: true,
	fictitious: false
};
const documents: DossierDocuments = {total: 0, truncated: false, documents: []};

interface Title {
	conversationId: string;
	navs?: string;
}

describe('DossierStore', () => {
	let store: DossierStore;
	let current: ReturnType<typeof signal<Title | null>>;
	let conversations: {current: typeof current; ensureCurrent: jest.Mock; setNavs: jest.Mock};
	let chat: {newChat: jest.Mock; canUseDossiers: ReturnType<typeof signal<boolean>>};
	let service: {pin: jest.Mock; unpin: jest.Mock; person: jest.Mock; documents: jest.Mock};

	beforeEach(() => {
		current = signal<Title | null>({conversationId: 'c1', navs: NAVS});
		conversations = {
			current,
			ensureCurrent: jest.fn((_title: string, id = 'reserved') => {
				const existing = current();
				if (existing) return existing.conversationId;
				current.set({conversationId: id});
				return id;
			}),
			setNavs: jest.fn((id: string, navs: string | null) => {
				if (current()?.conversationId === id) current.set({conversationId: id, navs: navs ?? undefined});
			})
		};
		chat = {newChat: jest.fn(() => current.set(null)), canUseDossiers: signal(true)};
		service = {
			pin: jest.fn((_id: string, navs: string) => of({navs})),
			unpin: jest.fn(() => of(undefined)),
			person: jest.fn(() => of({person})),
			documents: jest.fn(() => of(documents))
		};
		TestBed.configureTestingModule({
			providers: [
				DossierStore,
				{provide: ChatConversationsStore, useValue: conversations},
				{provide: ChatStore, useValue: chat},
				{provide: DossierService, useValue: service}
			]
		});
		store = TestBed.inject(DossierStore);
	});

	it('passe en mode Dossier pour une conversation épinglée et lit la personne et les documents', () => {
		TestBed.tick();

		expect(store.active()).toBe(true);
		expect(store.navs()).toBe(NAVS);
		expect(service.person).toHaveBeenCalledWith('c1');
		expect(store.person()).toEqual({status: 'ready', value: person});
		expect(store.documents()).toEqual({status: 'ready', value: documents});
	});

	it('reste en mode classique sans dossier ni conversation, sans rien lire', () => {
		current.set({conversationId: 'c1'});
		TestBed.tick();
		expect(store.active()).toBe(false);

		current.set(null);
		TestBed.tick();
		expect(store.conversationId()).toBeNull();
		expect(service.person).not.toHaveBeenCalled();
		expect(store.person()).toEqual({status: 'loading'});
	});

	it('sans accès aux dossiers, ouvre une conversation épinglée en mode classique, sans rien lire', () => {
		chat.canUseDossiers.set(false);
		TestBed.tick();

		expect(store.active()).toBe(false);
		expect(store.navs()).toBeNull();
		expect(service.person).not.toHaveBeenCalled();
	});

	it('affiche la visionneuse dans le volet des documents puis rétablit le volet d’origine', () => {
		TestBed.tick();
		store.pane.set('chat');

		store.viewerOpened();
		store.viewerOpened();
		expect(store.pane()).toBe('documents');

		store.viewerClosed();
		expect(store.pane()).toBe('chat');
		store.pane.set('documents');
		store.viewerClosed();
		expect(store.pane()).toBe('documents');
	});

	it('ramène à la conversation une source ouverte depuis celle-ci, visionneuse déjà ouverte', () => {
		TestBed.tick();
		store.viewerOpened();
		store.pane.set('chat');

		store.viewerOpened();
		store.viewerClosed();

		expect(store.pane()).toBe('chat');
	});

	it('oublie le volet d’origine au changement de dossier', () => {
		TestBed.tick();
		store.pane.set('chat');
		store.viewerOpened();

		current.set({conversationId: 'c2', navs: NAVS});
		TestBed.tick();
		store.viewerClosed();

		expect(store.pane()).toBe('documents');
	});

	it('relit au changement de dossier, annule les lectures en cours et revient au volet des documents', () => {
		const pending = new Subject<DossierDocuments>();
		service.documents.mockReturnValueOnce(pending);
		TestBed.tick();
		store.pane.set('chat');

		current.set({conversationId: 'c2', navs: NAVS});
		TestBed.tick();

		expect(pending.observed).toBe(false);
		expect(service.person).toHaveBeenLastCalledWith('c2');
		expect(store.pane()).toBe('documents');
		expect(store.documents()).toEqual({status: 'ready', value: documents});
	});

	it('signale séparément les erreurs de la personne et des documents, et relit à la demande', () => {
		service.person.mockReturnValue(throwError(() => httpError(503)));
		service.documents.mockReturnValue(throwError(() => new Error('réseau')));
		TestBed.tick();
		expect(store.person()).toEqual({status: 'unavailable'});
		expect(store.documents()).toEqual({status: 'error'});

		service.person.mockReturnValue(of({person}));
		service.documents.mockReturnValue(of(documents));
		store.reload();
		expect(store.person()).toEqual({status: 'ready', value: person});
		expect(store.documents()).toEqual({status: 'ready', value: documents});
	});

	it('revient au mode classique si le dossier a été retiré entre-temps (404)', () => {
		service.person.mockReturnValue(throwError(() => httpError(404)));
		TestBed.tick();

		expect(conversations.setNavs).toHaveBeenCalledWith('c1', null);
		expect(store.active()).toBe(false);
	});

	it('ouvre le dossier dans une nouvelle conversation une fois le NAVS accepté', () => {
		const pending = new Subject<{navs: string}>();
		service.pin.mockReturnValue(pending);
		const opened = jest.fn();

		store.open(NAVS, opened);
		expect(store.opening()).toBe(true);
		const id = service.pin.mock.calls[0][0];
		expect(id).not.toBe('c1');
		pending.next({navs: NAVS});
		pending.complete();
		TestBed.tick();

		expect(store.opening()).toBe(false);
		expect(chat.newChat).toHaveBeenCalled();
		expect(conversations.ensureCurrent).toHaveBeenCalledWith('', id);
		expect(conversations.setNavs).toHaveBeenCalledWith(id, NAVS);
		expect(opened).toHaveBeenCalled();
		expect(store.active()).toBe(true);
		expect(service.person).toHaveBeenLastCalledWith(id);
	});

	it('signale un NAVS refusé (400), le service indisponible ou une autre erreur à l’ouverture', () => {
		service.pin.mockReturnValue(throwError(() => httpError(400)));
		store.open(NAVS);
		expect(store.openError()).toBe('invalid');
		expect(store.opening()).toBe(false);

		service.pin.mockReturnValue(throwError(() => httpError(503)));
		store.open(NAVS);
		expect(store.openError()).toBe('unavailable');

		service.pin.mockReturnValue(throwError(() => httpError(500)));
		store.open(NAVS);
		expect(store.openError()).toBe('error');
		expect(chat.newChat).not.toHaveBeenCalled();
	});

	it('abandonne une ouverture en cours à la demande, sans toucher à une demande qui l’a remplacée', () => {
		const pending = new Subject<{navs: string}>();
		service.pin.mockReturnValue(pending);
		store.open(NAVS).unsubscribe();

		expect(pending.observed).toBe(false);
		expect(store.opening()).toBe(false);
		expect(chat.newChat).not.toHaveBeenCalled();

		const replaced = store.open(NAVS);
		store.attach(NAVS);
		replaced.unsubscribe();

		expect(pending.observed).toBe(true);
		expect(store.opening()).toBe(true);
	});

	it('annule une ouverture en cours si une autre est demandée', () => {
		const first = new Subject<{navs: string}>();
		service.pin.mockReturnValueOnce(first);
		store.open(NAVS);

		store.open(NAVS);

		expect(first.observed).toBe(false);
		expect(service.pin).toHaveBeenCalledTimes(2);
	});

	it('épingle le dossier à la conversation courante, sans en changer', () => {
		current.set({conversationId: 'c1'});
		TestBed.tick();
		const attached = jest.fn();
		store.attach(NAVS, attached);
		TestBed.tick();

		expect(attached).toHaveBeenCalled();
		expect(store.pane()).toBe('chat');
		expect(service.pin).toHaveBeenCalledWith('c1', NAVS);
		expect(chat.newChat).not.toHaveBeenCalled();
		expect(conversations.setNavs).toHaveBeenCalledWith('c1', NAVS);
		expect(store.conversationId()).toBe('c1');
		expect(store.active()).toBe(true);
	});

	it('réserve la conversation dès la demande si aucune n’est ouverte, et signale un échec', () => {
		current.set(null);
		const pending = new Subject<{navs: string}>();
		service.pin.mockReturnValueOnce(pending);

		store.attach(NAVS);

		expect(store.conversationId()).toBe('reserved');
		expect(service.pin).toHaveBeenCalledWith('reserved', NAVS);
		pending.next({navs: NAVS});
		expect(store.active()).toBe(true);

		service.pin.mockReturnValue(throwError(() => httpError(503)));
		current.set({conversationId: 'c2'});
		store.attach(NAVS);
		expect(store.openError()).toBe('unavailable');
		expect(store.active()).toBe(false);
	});

	it('n’affiche pas de nouveau une conversation quittée pendant l’épinglage, dossier tout de même attaché', () => {
		current.set({conversationId: 'c1'});
		const pending = new Subject<{navs: string}>();
		service.pin.mockReturnValueOnce(pending);
		const attached = jest.fn();
		store.attach(NAVS, attached);

		chat.newChat();
		pending.next({navs: NAVS});

		expect(store.conversationId()).toBeNull();
		expect(conversations.setNavs).toHaveBeenCalledWith('c1', NAVS);
		expect(attached).not.toHaveBeenCalled();
	});

	it('détache le dossier : la conversation reste ouverte, en mode classique', () => {
		TestBed.tick();

		store.detach();

		expect(service.unpin).toHaveBeenCalledWith('c1');
		expect(conversations.setNavs).toHaveBeenCalledWith('c1', null);
		expect(store.conversationId()).toBe('c1');
		expect(store.active()).toBe(false);
	});

	it('ne détache rien sans conversation, ni en cas d’échec', () => {
		current.set(null);
		store.detach();
		expect(service.unpin).not.toHaveBeenCalled();

		current.set({conversationId: 'c1', navs: NAVS});
		service.unpin.mockReturnValue(throwError(() => httpError(500)));
		store.detach();
		expect(conversations.setNavs).not.toHaveBeenCalled();
	});

	it('quitte le dossier pour une nouvelle conversation', () => {
		store.leave();

		expect(chat.newChat).toHaveBeenCalled();
		expect(store.active()).toBe(false);
	});
});
