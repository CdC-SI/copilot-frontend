import {TestBed} from '@angular/core/testing';
import {Subject, of, throwError} from 'rxjs';
import {Artifact} from '../../shared/model/artifact';
import {ArtifactService} from '../../shared/services/artifact.service';
import {SourceViewerStore} from '../../shared/components/source-viewer/source-viewer.store';
import * as fileDownload from '../../shared/utils/file-download.utils';
import {ArtifactsStore} from './artifacts.store';

const anArtifact = (patch: Partial<Artifact> = {}): Artifact => ({
	id: 'a1',
	type: 'document',
	title: 'Courrier',
	content: '# Courrier',
	createdAt: '2026-12-14T09:00:00Z',
	updatedAt: '2026-12-14T09:00:00Z',
	...patch
});

describe('ArtifactsStore', () => {
	let store: ArtifactsStore;
	let service: {list: jest.Mock; get: jest.Mock; update: jest.Mock; export: jest.Mock; slide: jest.Mock};
	let viewer: {close: jest.Mock};
	const older = anArtifact({id: 'a1', title: 'Ancien', updatedAt: '2026-12-14T09:00:00Z'});
	const newer = anArtifact({id: 'a2', title: 'Récent', updatedAt: '2026-12-14T09:30:00.5Z'});
	const withContent = (artifact: Artifact): Artifact => ({...artifact, content: `# ${artifact.title}`});

	beforeEach(() => {
		service = {
			list: jest.fn(() => of([older, newer])),
			get: jest.fn((_: string, id: string) => of(withContent(id === 'a2' ? newer : older))),
			update: jest.fn(),
			export: jest.fn(() => of(new Blob(['x']))),
			slide: jest.fn(() => of(new Blob(['png'])))
		};
		viewer = {close: jest.fn()};
		TestBed.configureTestingModule({
			providers: [ArtifactsStore, {provide: ArtifactService, useValue: service}, {provide: SourceViewerStore, useValue: viewer}]
		});
		store = TestBed.inject(ArtifactsStore);
	});

	afterEach(() => jest.restoreAllMocks());

	it('charge la liste de la conversation, sans ouvrir de document', () => {
		store.load('c1');

		expect(service.list).toHaveBeenCalledWith('c1');
		expect(store.artifacts()).toEqual([older, newer]);
		expect(store.isOpen()).toBe(false);
	});

	it('ne charge rien pour une nouvelle conversation et ignore une liste en échec', () => {
		store.load(null);
		expect(service.list).not.toHaveBeenCalled();

		service.list.mockReturnValueOnce(throwError(() => new Error('500')));
		store.load('c1');
		expect(store.artifacts()).toEqual([]);

		store.load('c1');
		expect(store.artifacts()).toHaveLength(2);
	});

	it('ignore la liste d’une conversation quittée entre-temps', () => {
		const pending = new Subject<Artifact[]>();
		service.list.mockReturnValueOnce(pending);
		store.load('c1');
		store.load('c2');
		pending.next([older]);

		expect(store.artifacts()).toEqual([older, newer]);
		expect(store.isOpen()).toBe(false);
	});

	it('ouvre le document modifié en dernier après un outil de ZIA, et ferme le panneau des sources', () => {
		store.load('c1');

		store.changed('c1');

		expect(viewer.close).toHaveBeenCalled();
		expect(store.selectedId()).toBe('a2');
		expect(service.get).toHaveBeenCalledWith('c1', 'a2');
		expect(store.document()).toEqual({status: 'ready', artifact: withContent(newer)});
	});

	it('rafraîchit la liste après une reprise sans toucher au document affiché', () => {
		store.load('c1');
		store.open('a1');
		store.startEdit();
		service.get.mockClear();
		service.list.mockReturnValueOnce(of([older]));
		store.refresh('c2');
		store.refresh('c1');

		expect(store.artifacts()).toEqual([older]);
		expect(store.selectedId()).toBe('a1');
		expect(store.draft()).not.toBeNull();
		expect(service.get).not.toHaveBeenCalled();

		const edited = {...older, updatedAt: '2026-12-14T12:00:00Z'};
		service.list.mockReturnValueOnce(of([edited]));
		service.get.mockReturnValueOnce(of(withContent(edited)));
		store.refresh('c1');

		expect(service.get).toHaveBeenCalledWith('c1', 'a1');
		expect(store.document()?.artifact?.updatedAt).toBe(edited.updatedAt);
		expect(store.draft()).toEqual(expect.objectContaining({base: older.updatedAt}));
	});

	it('rend le focus à l’élément d’origine après une ouverture automatique', () => {
		jest.useFakeTimers();
		const button = document.body.appendChild(document.createElement('button'));
		button.focus();
		store.load('c1');
		store.changed('c1');
		button.blur();

		store.close();
		jest.runAllTimers();

		expect(document.activeElement).toBe(button);
		button.remove();
		jest.useRealTimers();
	});

	it('ignore un outil d’une autre conversation et une liste vide', () => {
		store.load('c1');
		store.changed('c2');
		service.list.mockReturnValueOnce(of([]));
		store.changed('c1');

		expect(service.list).toHaveBeenCalledTimes(2);
		expect(store.isOpen()).toBe(false);
	});

	it('relit le document ouvert sans état de chargement quand ZIA le modifie à nouveau', () => {
		store.load('c1');
		store.changed('c1');
		const pending = new Subject<Artifact>();
		service.get.mockReturnValueOnce(pending);

		store.changed('c1');
		expect(store.document()?.status).toBe('ready');

		pending.next({...withContent(newer), title: 'Récent v2', updatedAt: '2026-12-14T10:00:00Z'});
		expect(store.document()?.artifact?.title).toBe('Récent v2');
		expect(store.artifacts()[1]).toEqual(expect.objectContaining({title: 'Récent v2', updatedAt: '2026-12-14T10:00:00Z'}));
	});

	it('pendant une édition, garde le document de l’utilisateur et le relit', () => {
		store.load('c1');
		store.open('a1');
		store.startEdit();
		service.get.mockClear();

		store.changed('c1');

		expect(store.selectedId()).toBe('a1');
		expect(service.get).toHaveBeenCalledWith('c1', 'a1');
		expect(store.draft()).toEqual({title: 'Ancien', content: '# Ancien', base: older.updatedAt});
	});

	it('conserve le document affiché si sa relecture échoue, et propose de réessayer sinon', () => {
		service.list.mockReturnValue(of([older]));
		store.load('c1');
		store.open('a1');
		service.get.mockReturnValueOnce(throwError(() => new Error('500')));
		store.changed('c1');
		expect(store.document()?.status).toBe('ready');

		service.get.mockReturnValueOnce(throwError(() => new Error('500')));
		store.retry();
		expect(store.document()).toEqual({status: 'error'});

		store.retry();
		expect(store.document()?.status).toBe('ready');
	});

	it('ignore un document reçu après le changement de sélection', () => {
		store.load('c1');
		const pending = new Subject<Artifact>();
		service.get.mockReturnValueOnce(pending);
		store.open('a1');
		store.close();
		pending.next(withContent(older));

		expect(store.document()).toBeNull();
	});

	it('ne rend pas le focus quand la page le place elle-même', () => {
		jest.useFakeTimers();
		const button = document.body.appendChild(document.createElement('button'));
		button.focus();
		store.load('c1');
		store.open('a1');
		button.blur();

		store.close(false);
		jest.runAllTimers();

		expect(document.activeElement).not.toBe(button);
		expect(store.document()).toBeNull();
		button.remove();
		jest.useRealTimers();
	});

	it('rend le focus à l’élément d’origine à la fermeture', () => {
		jest.useFakeTimers();
		const button = document.body.appendChild(document.createElement('button'));
		button.focus();
		store.load('c1');
		store.open('a1');
		button.blur();
		store.open('a2');

		store.close();
		jest.runAllTimers();

		expect(document.activeElement).toBe(button);
		expect(store.document()).toBeNull();
		store.close();
		button.remove();
		jest.useRealTimers();
	});

	describe('édition', () => {
		beforeEach(() => {
			store.load('c1');
			store.open('a1');
		});

		it('crée, modifie et abandonne un brouillon ; changer de document l’abandonne', () => {
			store.updateDraft({title: 'Ignoré'});
			expect(store.draft()).toBeNull();

			store.startEdit();
			store.updateDraft({content: '# Nouveau'});
			expect(store.draft()).toEqual({title: 'Ancien', content: '# Nouveau', base: older.updatedAt});
			store.cancelEdit();
			expect(store.draft()).toBeNull();

			store.startEdit();
			store.open('a2');
			expect(store.draft()).toBeNull();
		});

		it('enregistre le brouillon et affiche le document à jour', () => {
			const saved = {...withContent(older), title: 'Nouveau titre', updatedAt: '2026-12-14T11:00:00Z'};
			const response = new Subject<Artifact>();
			service.update.mockReturnValue(response);
			store.startEdit();
			store.updateDraft({title: 'Nouveau titre'});

			store.save();
			store.save();
			expect(store.saving()).toBe(true);
			response.next(saved);
			response.complete();

			expect(service.update).toHaveBeenCalledTimes(1);
			expect(service.update).toHaveBeenCalledWith('c1', 'a1', {title: 'Nouveau titre', content: '# Ancien'});
			expect(store.saving()).toBe(false);
			expect(store.draft()).toBeNull();
			expect(store.document()?.artifact).toEqual(saved);
			expect(store.artifacts()[0].title).toBe('Nouveau titre');
		});

		it('l’enregistrement l’emporte sur une relecture en cours', () => {
			const saved = {...withContent(older), content: '# Enregistré', updatedAt: '2026-12-14T11:00:00Z'};
			service.update.mockReturnValue(of(saved));
			const reread = new Subject<Artifact>();
			service.get.mockReturnValueOnce(reread);
			store.startEdit();
			store.changed('c1');

			store.save();
			reread.next(withContent(older));

			expect(store.document()?.artifact).toEqual(saved);
		});

		it('garde un brouillon modifié pendant l’enregistrement, sur la version enregistrée', () => {
			const saved = {...withContent(older), updatedAt: '2026-12-14T11:00:00Z'};
			const response = new Subject<Artifact>();
			service.update.mockReturnValue(response);
			store.startEdit();
			store.save();
			store.updateDraft({content: '# Suite'});

			response.next(saved);

			expect(store.draft()).toEqual({title: 'Ancien', content: '# Suite', base: saved.updatedAt});
		});

		it('ignore un enregistrement terminé après le changement de document', () => {
			const response = new Subject<Artifact>();
			service.update.mockReturnValue(response);
			store.startEdit();
			store.save();
			store.open('a2');
			store.startEdit();

			response.next({...withContent(older), updatedAt: '2026-12-14T11:00:00Z'});

			expect(store.draft()).toEqual({title: 'Récent', content: '# Récent', base: newer.updatedAt});
			expect(store.document()?.artifact?.id).toBe('a2');
		});

		it('conserve le brouillon si l’enregistrement échoue', () => {
			service.update.mockReturnValue(throwError(() => new Error('500')));
			store.startEdit();

			store.save();

			expect(store.draft()).not.toBeNull();
			expect(store.saving()).toBe(false);
		});

		it('n’enregistre rien sans brouillon', () => {
			store.save();

			expect(service.update).not.toHaveBeenCalled();
		});
	});

	it('exporte le document affiché sous son titre, une demande à la fois', () => {
		const download = jest.spyOn(fileDownload, 'downloadBlob').mockImplementation(() => undefined);
		const blob = new Blob(['%PDF']);
		const response = new Subject<Blob>();
		service.export.mockReturnValue(response);
		store.export('pdf');
		expect(service.export).not.toHaveBeenCalled();

		store.load('c1');
		store.open('a1');
		store.export('pdf');
		store.export('docx');
		expect(store.exporting()).toBe('pdf');
		response.next(blob);
		response.complete();

		expect(service.export).toHaveBeenCalledTimes(1);
		expect(service.export).toHaveBeenCalledWith('c1', 'a1', 'pdf');
		expect(download).toHaveBeenCalledWith(blob, 'Ancien.pdf');
		expect(store.exporting()).toBeNull();
	});

	it('charge l’aperçu d’une diapositive de la conversation courante, rien sans conversation', () => {
		const slides: Blob[] = [];
		store.slide('a1', 1).subscribe(blob => slides.push(blob));
		expect(service.slide).not.toHaveBeenCalled();

		store.load('c1');
		store.slide('a1', 2).subscribe(blob => slides.push(blob));

		expect(service.slide).toHaveBeenCalledWith('c1', 'a1', 2);
		expect(slides).toHaveLength(1);
	});

	it('n’exporte rien en cas d’échec (notification générique)', () => {
		const download = jest.spyOn(fileDownload, 'downloadBlob').mockImplementation(() => undefined);
		service.export.mockReturnValue(throwError(() => new Error('500')));
		store.load('c1');
		store.open('a1');

		store.export('docx');

		expect(download).not.toHaveBeenCalled();
		expect(store.exporting()).toBeNull();
	});
});
