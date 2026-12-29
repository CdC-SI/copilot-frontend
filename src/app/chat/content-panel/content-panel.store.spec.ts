import {WritableSignal, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {EMPTY, Subject} from 'rxjs';
import {aSource} from '../../../testing/stream-events';
import {SourceViewerStore} from '../../shared/components/source-viewer/source-viewer.store';
import {ArtifactsStore} from '../artifacts/artifacts.store';
import {ChatAttachmentsStore} from '../chat-attachments.store';
import {ChatStore} from '../chat.store';
import {ContentPanelStore} from './content-panel.store';

describe('ContentPanelStore', () => {
	let store: ContentPanelStore;
	let viewer: SourceViewerStore;
	let artifacts: {
		artifacts: WritableSignal<unknown[]>;
		isOpen: WritableSignal<boolean>;
		selectedId: WritableSignal<string | null>;
		draft: WritableSignal<unknown>;
		close: jest.Mock;
	};
	let sent: WritableSignal<unknown[]>;
	let focusRequests: Subject<void>;

	const source = aSource({documentId: 'chunk-1', citation: 1});

	beforeEach(() => {
		jest.useFakeTimers();
		artifacts = {
			artifacts: signal([]),
			isOpen: signal(false),
			selectedId: signal(null),
			draft: signal(null),
			close: jest.fn(() => artifacts.isOpen.set(false))
		};
		sent = signal([]);
		focusRequests = new Subject<void>();
		TestBed.configureTestingModule({
			providers: [
				ContentPanelStore,
				SourceViewerStore,
				{provide: ArtifactsStore, useValue: artifacts},
				{provide: ChatAttachmentsStore, useValue: {sent}},
				{provide: ChatStore, useValue: {focusRequests}}
			]
		});
		store = TestBed.inject(ContentPanelStore);
		viewer = TestBed.inject(SourceViewerStore);
		TestBed.tick();
	});

	afterEach(() => {
		document.body.replaceChildren();
		jest.useRealTimers();
	});

	it('compte les documents et les pièces jointes envoyées', () => {
		expect(store.count()).toBe(0);
		artifacts.artifacts.set([{}, {}]);
		sent.set([{}]);
		expect(store.count()).toBe(3);
	});

	it('affiche la source, puis le document, puis la liste', () => {
		expect(store.view()).toBeNull();
		store.openList();
		expect(store.view()).toBe('list');
		artifacts.isOpen.set(true);
		expect(store.view()).toBe('artifacts');
		viewer.open(source);
		expect(store.view()).toBe('viewer');
	});

	it('revient à la liste depuis l’élément lu, puis rend le focus au déclencheur à la fermeture', () => {
		const opener = document.createElement('button');
		document.body.append(opener);
		opener.focus();
		store.openList();
		viewer.open(source);
		TestBed.tick();

		store.back();
		TestBed.tick();
		expect(store.view()).toBe('list');
		expect(store.lastKey()).toBe('source:chunk-1:1');

		store.close();
		jest.runAllTimers();
		expect(store.view()).toBeNull();
		expect(document.activeElement).toBe(opener);
	});

	it('au retour, rend le focus à l’élément lu : atteint par précédent / suivant, fichier ou document', () => {
		const other = aSource({documentId: 'chunk-2', citation: 2});
		store.openList();
		viewer.open(source, [source, other]);
		viewer.next();
		store.back();
		expect(store.lastKey()).toBe('source:chunk-2:2');

		viewer.openFiles(
			[
				{title: 'a.pdf', load: () => EMPTY},
				{title: 'b.pdf', key: 'attachment:2', load: () => EMPTY}
			],
			0
		);
		store.back();
		expect(store.lastKey()).toBeNull();
		viewer.openFiles([{title: 'b.pdf', key: 'attachment:2', load: () => EMPTY}], 0);
		store.back();
		expect(store.lastKey()).toBe('attachment:2');

		artifacts.isOpen.set(true);
		artifacts.selectedId.set('a2');
		store.back();
		expect(store.lastKey()).toBe('artifact:a2');
	});

	it('« Retour » ferme aussi le document sous la source lue', () => {
		artifacts.isOpen.set(true);
		viewer.open(source);
		TestBed.tick();

		store.back();
		TestBed.tick();

		expect(artifacts.close).toHaveBeenCalled();
		expect(store.view()).toBe('list');
	});

	it('« Retour » et fermeture gardent le document en cours d’édition sous la source lue', () => {
		artifacts.isOpen.set(true);
		artifacts.draft.set({title: 'Brouillon'});
		viewer.open(source);
		TestBed.tick();

		store.back();
		TestBed.tick();
		expect(artifacts.close).not.toHaveBeenCalled();
		expect(store.view()).toBe('artifacts');

		viewer.open(source);
		TestBed.tick();
		store.close();
		TestBed.tick();
		expect(artifacts.close).not.toHaveBeenCalled();
		expect(store.view()).toBe('artifacts');
	});

	it('propose « Retour » pour un élément ouvert depuis le fil, pas pour un fichier du dossier', () => {
		expect(store.canGoBack()).toBe(false);
		viewer.open(source, [source], 'answer-1');
		expect(store.canGoBack()).toBe(true);
		viewer.close();
		viewer.open(source);
		expect(store.canGoBack()).toBe(false);
		viewer.close();
		artifacts.isOpen.set(true);
		expect(store.canGoBack()).toBe(true);
	});

	it('« Retour » depuis un élément ouvert depuis le fil : la liste s’ouvre sur cet élément', () => {
		viewer.open(source, [source], 'answer-1');
		TestBed.tick();

		store.back();
		TestBed.tick();
		expect(store.view()).toBe('list');
		expect(store.lastKey()).toBe('source:chunk-1:1');
	});

	it('ignore « Retour » sans élément lu', () => {
		store.back();
		TestBed.tick();
		expect(store.view()).toBeNull();
	});

	it('fermer l’élément lu ferme tout le panneau, focus rendu à la saisie sans déclencheur', () => {
		const focus = jest.fn();
		focusRequests.subscribe(focus);
		viewer.open(source);
		TestBed.tick();
		store.back();
		TestBed.tick();
		viewer.open(source);
		TestBed.tick();

		viewer.close();
		TestBed.tick();

		expect(store.view()).toBeNull();
		expect(focus).toHaveBeenCalledTimes(1);
	});

	it('garde la réponse dont une source a été ouverte après la fermeture de la source', () => {
		expect(store.answerId()).toBeNull();
		viewer.open(source, [source], 'answer-1');
		TestBed.tick();
		viewer.close();
		TestBed.tick();
		expect(store.answerId()).toBe('answer-1');
	});

	it('se réinitialise au changement de conversation, sans rendre le focus', () => {
		const focus = jest.fn();
		focusRequests.subscribe(focus);
		store.openList();
		store.reset();
		expect(store.view()).toBeNull();
		store.close();
		expect(focus).not.toHaveBeenCalled();
	});
});
