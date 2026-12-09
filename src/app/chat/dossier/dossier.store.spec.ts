import {HttpErrorResponse} from '@angular/common/http';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Subject, of, throwError} from 'rxjs';
import {DossierDocuments, InsuredPerson} from '../../shared/model/dossier';
import {DossierService} from '../../shared/services/dossier.service';
import {ChatConversationsStore} from '../chat-conversations.store';
import {DossierStore} from './dossier.store';

const httpError = (status: number): HttpErrorResponse => new HttpErrorResponse({status});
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

describe('DossierStore', () => {
	let store: DossierStore;
	let current: ReturnType<typeof signal<{conversationId: string} | null>>;
	let conversations: {current: typeof current; ensureCurrent: jest.Mock};
	let service: {get: jest.Mock; pin: jest.Mock; unpin: jest.Mock; person: jest.Mock; documents: jest.Mock};

	const open = (): void => {
		store.open();
		TestBed.tick();
	};

	beforeEach(() => {
		current = signal<{conversationId: string} | null>({conversationId: 'c1'});
		conversations = {current, ensureCurrent: jest.fn(() => current()?.conversationId ?? 'new')};
		service = {
			get: jest.fn(() => of({navs: '756.1234.5678.97'})),
			pin: jest.fn((_id: string, navs: string) => of({navs})),
			unpin: jest.fn(() => of(undefined)),
			person: jest.fn(() => of({person})),
			documents: jest.fn(() => of(documents))
		};
		TestBed.configureTestingModule({
			providers: [DossierStore, {provide: ChatConversationsStore, useValue: conversations}, {provide: DossierService, useValue: service}]
		});
		store = TestBed.inject(DossierStore);
	});

	it('lit le dossier à l’ouverture, puis la personne et les documents', () => {
		TestBed.tick();
		expect(service.get).not.toHaveBeenCalled();

		open();

		expect(service.get).toHaveBeenCalledWith('c1');
		expect(store.status()).toBe('pinned');
		expect(store.navs()).toBe('756.1234.5678.97');
		expect(store.person()).toEqual({status: 'ready', value: person});
		expect(store.documents()).toEqual({status: 'ready', value: documents});
	});

	it('propose la saisie sans dossier ou sans conversation', () => {
		service.get.mockReturnValue(of(null));
		open();
		expect(store.status()).toBe('none');

		current.set(null);
		TestBed.tick();
		expect(store.status()).toBe('none');
		expect(service.get).toHaveBeenCalledTimes(1);
	});

	it('relit le dossier au changement de conversation et à la réouverture, pas sinon', () => {
		open();
		TestBed.tick();
		current.set({conversationId: 'c2'});
		TestBed.tick();
		expect(service.get).toHaveBeenLastCalledWith('c2');

		store.toggle();
		TestBed.tick();
		expect(store.isOpen()).toBe(false);
		store.toggle();
		TestBed.tick();

		expect(store.isOpen()).toBe(true);
		expect(service.get).toHaveBeenCalledTimes(3);
	});

	it('signale le service indisponible (503) ou une autre erreur, et relit à la demande', () => {
		service.get.mockReturnValue(throwError(() => httpError(503)));
		open();
		expect(store.status()).toBe('unavailable');

		service.get.mockReturnValue(throwError(() => new Error('réseau')));
		store.reload();
		expect(store.status()).toBe('error');

		service.get.mockReturnValue(of(null));
		store.reload();
		expect(store.status()).toBe('none');
	});

	it('affiche le chargement tant que le dossier n’est pas lu, et l’annule à la fermeture', () => {
		const pending = new Subject<{navs: string} | null>();
		service.get.mockReturnValue(pending);
		open();
		expect(store.status()).toBe('loading');

		store.close();
		expect(pending.observed).toBe(false);
	});

	it('signale séparément les erreurs de la personne et des documents', () => {
		service.person.mockReturnValue(throwError(() => httpError(503)));
		service.documents.mockReturnValue(throwError(() => httpError(500)));
		open();

		expect(store.status()).toBe('pinned');
		expect(store.person()).toEqual({status: 'unavailable'});
		expect(store.documents()).toEqual({status: 'error'});
	});

	it('revient à la saisie si le dossier a été retiré entre-temps (404)', () => {
		const personRequest = new Subject<{person: InsuredPerson | null}>();
		const documentsRequest = new Subject<DossierDocuments>();
		service.person.mockReturnValue(personRequest);
		service.documents.mockReturnValue(documentsRequest);
		open();
		personRequest.error(httpError(404));

		expect(store.status()).toBe('none');
		expect(store.navs()).toBeNull();
		expect(documentsRequest.observed).toBe(false);
	});

	it('épingle le NAVS à la conversation, créée si besoin, sans relire le dossier', () => {
		service.get.mockReturnValue(of(null));
		current.set(null);
		open();
		conversations.ensureCurrent.mockImplementation(() => {
			current.set({conversationId: 'new'});
			return 'new';
		});

		store.pin('756.1234.5678.97');
		TestBed.tick();

		expect(conversations.ensureCurrent).toHaveBeenCalledWith('');
		expect(service.pin).toHaveBeenCalledWith('new', '756.1234.5678.97');
		expect(service.get).not.toHaveBeenCalled();
		expect(store.saving()).toBe(false);
		expect(store.status()).toBe('pinned');
		expect(service.person).toHaveBeenCalledWith('new');
	});

	it('signale un NAVS refusé (400), le service indisponible ou une autre erreur à l’épinglage', () => {
		service.get.mockReturnValue(of(null));
		open();
		const pending = new Subject<{navs: string}>();
		service.pin.mockReturnValue(pending);
		store.pin('756.1234.5678.97');
		expect(store.saving()).toBe(true);
		pending.error(httpError(400));
		expect(store.saving()).toBe(false);
		expect(store.saveError()).toBe('invalid');

		service.pin.mockReturnValue(throwError(() => httpError(503)));
		store.pin('756.1234.5678.97');
		expect(store.saveError()).toBe('unavailable');

		service.pin.mockReturnValue(throwError(() => httpError(500)));
		store.pin('756.1234.5678.97');
		expect(store.saveError()).toBe('error');
		expect(store.status()).toBe('none');
	});

	it('retire le dossier et revient à la saisie', () => {
		open();

		service.unpin.mockReturnValue(of(undefined));
		store.unpin();
		expect(service.unpin).toHaveBeenCalledWith('c1');
		expect(store.status()).toBe('none');
	});

	it('relit le dossier si le retrait échoue, même si la personne et les documents étaient en cours de lecture', () => {
		service.person.mockReturnValue(new Subject());
		service.documents.mockReturnValue(new Subject());
		open();
		expect(store.person()).toEqual({status: 'loading'});
		service.person.mockReturnValue(of({person}));
		service.documents.mockReturnValue(of(documents));
		service.unpin.mockReturnValue(throwError(() => httpError(500)));

		store.unpin();

		expect(service.get).toHaveBeenCalledTimes(2);
		expect(store.status()).toBe('pinned');
		expect(store.person()).toEqual({status: 'ready', value: person});
		expect(store.documents()).toEqual({status: 'ready', value: documents});
	});

	it('termine l’enregistrement si l’épinglage en cours est annulé (fermeture du panneau)', () => {
		service.get.mockReturnValue(of(null));
		open();
		const pending = new Subject<{navs: string}>();
		service.pin.mockReturnValue(pending);
		store.pin('756.1234.5678.97');
		expect(store.saving()).toBe(true);

		store.close();

		expect(pending.observed).toBe(false);
		expect(store.saving()).toBe(false);
	});

	it('ne retire rien sans conversation', () => {
		current.set(null);
		store.unpin();
		expect(service.unpin).not.toHaveBeenCalled();
	});

	it('rend le focus au déclencheur à la fermeture, sauf demande contraire', () => {
		jest.useFakeTimers();
		const trigger = document.body.appendChild(document.createElement('button'));
		trigger.focus();
		open();
		trigger.blur();

		store.close();
		jest.runAllTimers();
		expect(document.activeElement).toBe(trigger);

		open();
		trigger.blur();
		store.close(false);
		store.close();
		jest.runAllTimers();
		expect(document.activeElement).not.toBe(trigger);

		trigger.remove();
		jest.useRealTimers();
	});
});
