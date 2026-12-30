import {WritableSignal, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {BreakpointObserver, BreakpointState} from '@angular/cdk/layout';
import {MatDialog} from '@angular/material/dialog';
import {BehaviorSubject, Subject} from 'rxjs';
import {aSource} from '../../testing/stream-events';
import {SourceViewerStore} from '../shared/components/source-viewer/source-viewer.store';
import {UserAuthDialogService} from './services';
import {ChatComponent} from './chat.component';
import {ChatStore} from './chat.store';
import {DossierStore} from './dossier/dossier.store';
import {ArtifactsStore} from './artifacts/artifacts.store';
import {ChatAttachmentsStore} from './chat-attachments.store';
import {ContentPanelStore} from './content-panel/content-panel.store';
import {KeyboardShortcutsDialogComponent} from '../shared/components/keyboard-shortcuts/keyboard-shortcuts-dialog.component';

/** Logique de la page (raccourcis, dépôt de fichiers), sans rendu du gabarit. */
describe('ChatComponent', () => {
	let component: ChatComponent;
	let viewer: SourceViewerStore;
	let dossier: {active: WritableSignal<boolean>; pane: WritableSignal<string>; viewerOpened: jest.Mock; viewerClosed: jest.Mock};
	let artifacts: {
		artifacts: WritableSignal<unknown[]>;
		isOpen: WritableSignal<boolean>;
		draft: WritableSignal<object | null>;
		load: jest.Mock;
		close: jest.Mock;
	};
	let content: ContentPanelStore;
	let dialog: {openDialogs: unknown[]; open: jest.Mock};
	let narrowScreen: BehaviorSubject<BreakpointState>;
	let chatStore: {
		currentConversation: ReturnType<typeof signal<{conversationId: string} | null>>;
		isGenerating: ReturnType<typeof signal<boolean>>;
		isStopping: ReturnType<typeof signal<boolean>>;
		stopGeneration: jest.Mock;
		addAttachments: jest.Mock;
		prefill: jest.Mock;
		focusRequests: Subject<void>;
		editRequests: Subject<void>;
		newChat: jest.Mock;
	};

	const files = (...names: string[]): File[] => names.map(name => new File(['x'], name));
	const dragEvent = (dropped: File[] = []): DragEvent => ({preventDefault: jest.fn(), dataTransfer: {files: dropped}}) as unknown as DragEvent;

	beforeEach(() => {
		chatStore = {
			currentConversation: signal<{conversationId: string} | null>({conversationId: 'c-1'}),
			isGenerating: signal(false),
			isStopping: signal(false),
			stopGeneration: jest.fn(),
			addAttachments: jest.fn(),
			prefill: jest.fn(),
			focusRequests: new Subject<void>(),
			editRequests: new Subject<void>(),
			newChat: jest.fn()
		};
		dossier = {active: signal(false), pane: signal('documents'), viewerOpened: jest.fn(), viewerClosed: jest.fn()};
		artifacts = {artifacts: signal([]), isOpen: signal(false), draft: signal(null), load: jest.fn(), close: jest.fn(() => artifacts.isOpen.set(false))};
		dialog = {openDialogs: [], open: jest.fn()};
		narrowScreen = new BehaviorSubject<BreakpointState>({matches: false, breakpoints: {}});
		TestBed.configureTestingModule({
			providers: [
				SourceViewerStore,
				ContentPanelStore,
				{provide: ChatAttachmentsStore, useValue: {sent: signal([])}},
				{provide: ChatStore, useValue: chatStore},
				{provide: DossierStore, useValue: dossier},
				{provide: ArtifactsStore, useValue: artifacts},
				{provide: MatDialog, useValue: dialog},
				{provide: BreakpointObserver, useValue: {observe: () => narrowScreen}},
				{provide: UserAuthDialogService, useValue: {}}
			]
		});
		viewer = TestBed.inject(SourceViewerStore);
		content = TestBed.inject(ContentPanelStore);
		component = TestBed.runInInjectionContext(() => new ChatComponent());
		TestBed.tick();
	});

	describe('Échap', () => {
		it('ferme d’abord le panneau des sources, sans arrêter la génération', () => {
			chatStore.isGenerating.set(true);
			viewer.open(aSource({documentId: 'doc-1'}));

			component.onEscape();

			expect(viewer.isOpen()).toBe(false);
			expect(chatStore.stopGeneration).not.toHaveBeenCalled();
		});

		it('ferme ensuite le panneau des documents, sauf pendant une édition', () => {
			chatStore.isGenerating.set(true);
			artifacts.isOpen.set(true);
			artifacts.draft.set({});

			component.onEscape();
			expect(artifacts.close).not.toHaveBeenCalled();
			expect(chatStore.stopGeneration).toHaveBeenCalledTimes(1);

			artifacts.draft.set(null);
			chatStore.stopGeneration.mockClear();
			component.onEscape();
			expect(artifacts.close).toHaveBeenCalledTimes(1);
			expect(chatStore.stopGeneration).not.toHaveBeenCalled();
		});

		it('ferme ensuite la liste du contenu, sans arrêter la génération', () => {
			chatStore.isGenerating.set(true);
			content.openList();

			component.onEscape();

			expect(content.view()).toBeNull();
			expect(chatStore.stopGeneration).not.toHaveBeenCalled();
		});

		it('arrête la génération en cours quand le panneau est fermé', () => {
			chatStore.isGenerating.set(true);

			component.onEscape();

			expect(chatStore.stopGeneration).toHaveBeenCalledTimes(1);
		});

		it('ne fait rien pendant un arrêt en cours ou sans génération', () => {
			component.onEscape();
			chatStore.isGenerating.set(true);
			chatStore.isStopping.set(true);
			component.onEscape();

			expect(chatStore.stopGeneration).not.toHaveBeenCalled();
		});

		it('est ignoré quand une boîte de dialogue est ouverte', () => {
			dialog.openDialogs = [{}];
			chatStore.isGenerating.set(true);
			viewer.open(aSource({documentId: 'doc-1'}));

			component.onEscape();

			expect(viewer.isOpen()).toBe(true);
			expect(chatStore.stopGeneration).not.toHaveBeenCalled();
		});
	});

	describe('raccourcis clavier', () => {
		const press = (key: string, init: KeyboardEventInit = {}): KeyboardEvent => {
			const event = new KeyboardEvent('keydown', {key, cancelable: true, ...init});
			component.onShortcut(event);
			return event;
		};

		it('Ctrl+Maj+O (ou ⌘+Maj+O) ouvre une nouvelle conversation', () => {
			expect(press('O', {ctrlKey: true, shiftKey: true}).defaultPrevented).toBe(true);
			press('o', {metaKey: true, shiftKey: true});
			press('o', {ctrlKey: true});

			expect(chatStore.newChat).toHaveBeenCalledTimes(2);
		});

		it('Maj+Échap rend le fil visible et le focus à la saisie, même depuis un autre champ', () => {
			const focus = jest.fn();
			chatStore.focusRequests.subscribe(focus);
			const other = document.body.appendChild(document.createElement('input'));
			other.focus();
			dossier.active.set(true);

			expect(press('Escape', {shiftKey: true}).defaultPrevented).toBe(true);

			expect(document.activeElement).not.toBe(other);
			expect(dossier.pane()).toBe('chat');
			expect(focus).toHaveBeenCalledTimes(1);
			other.remove();
		});

		it('Ctrl+Maj+Retour arrière demande la modification de la dernière question, panneau en surcouche fermé', () => {
			const edits = jest.fn();
			chatStore.editRequests.subscribe(edits);
			narrowScreen.next({matches: true, breakpoints: {}});
			content.openList();

			press('Backspace', {ctrlKey: true, shiftKey: true});

			expect(edits).toHaveBeenCalledTimes(1);
			expect(content.view()).toBeNull();
		});

		it('laisse le focus au document en cours d’édition si son panneau en surcouche ne peut pas se fermer', () => {
			const focus = jest.fn();
			const edits = jest.fn();
			chatStore.focusRequests.subscribe(focus);
			chatStore.editRequests.subscribe(edits);
			narrowScreen.next({matches: true, breakpoints: {}});
			artifacts.isOpen.set(true);
			artifacts.draft.set({});
			const editor = document.body.appendChild(document.createElement('textarea'));
			editor.focus();

			expect(press('Escape', {shiftKey: true}).defaultPrevented).toBe(false);
			expect(press('Backspace', {ctrlKey: true, shiftKey: true}).defaultPrevented).toBe(false);

			expect(document.activeElement).toBe(editor);
			expect(focus).not.toHaveBeenCalled();
			expect(edits).not.toHaveBeenCalled();
			editor.remove();
		});

		it('Ctrl+/ ouvre la liste des raccourcis, Maj admise', () => {
			press('/', {ctrlKey: true});
			press('/', {metaKey: true, shiftKey: true});

			expect(dialog.open).toHaveBeenCalledTimes(2);
			expect(dialog.open).toHaveBeenCalledWith(KeyboardShortcutsDialogComponent, expect.anything());
		});

		it('ignore les autres touches, Alt, un événement déjà traité ou une boîte de dialogue ouverte', () => {
			expect(press('o', {ctrlKey: true, shiftKey: true, altKey: true}).defaultPrevented).toBe(false);
			expect(press('Escape').defaultPrevented).toBe(false);
			expect(press('a', {ctrlKey: true}).defaultPrevented).toBe(false);
			const handled = new KeyboardEvent('keydown', {key: '/', ctrlKey: true, cancelable: true});
			handled.preventDefault();
			component.onShortcut(handled);
			dialog.openDialogs = [{}];
			press('/', {ctrlKey: true});

			expect(dialog.open).not.toHaveBeenCalled();
			expect(chatStore.newChat).not.toHaveBeenCalled();
		});
	});

	it('ferme le panneau et recharge les documents au changement de conversation', () => {
		content.openList();
		viewer.open(aSource({documentId: 'doc-1'}));
		TestBed.tick();
		expect(viewer.isOpen()).toBe(true);
		expect(artifacts.load).toHaveBeenCalledWith('c-1');

		chatStore.currentConversation.set({conversationId: 'c-2'});
		TestBed.tick();

		expect(viewer.isOpen()).toBe(false);
		expect(content.view()).toBeNull();
		expect(artifacts.load).toHaveBeenLastCalledWith('c-2');
	});

	it('affiche les sources en priorité, puis les documents, dans le même panneau latéral', () => {
		const sidePanel = (): string | null => (component as unknown as {sidePanel: () => string | null}).sidePanel();
		const overlay = (): boolean => (component as unknown as {panelOverlay: () => boolean}).panelOverlay();
		expect(sidePanel()).toBeNull();

		artifacts.isOpen.set(true);
		expect(sidePanel()).toBe('artifacts');
		narrowScreen.next({matches: true, breakpoints: {}});
		expect(overlay()).toBe(true);

		viewer.open(aSource({documentId: 'doc-1'}));
		expect(sidePanel()).toBe('viewer');
		viewer.close();
		expect(sidePanel()).toBe('artifacts');
		artifacts.isOpen.set(false);
		content.openList();
		expect(sidePanel()).toBe('list');
	});

	it('« Demander à ZIA » prépare la question et ferme le panneau en surcouche', () => {
		artifacts.isOpen.set(true);
		component.askZia('> passage\n\n');
		expect(chatStore.prefill).toHaveBeenCalledWith('> passage\n\n');
		expect(artifacts.close).not.toHaveBeenCalled();

		narrowScreen.next({matches: true, breakpoints: {}});
		component.askZia('> autre\n\n');
		expect(artifacts.close).toHaveBeenCalled();
	});

	it('« Demander à ZIA » en mode Dossier affiche le volet du chat', () => {
		dossier.active.set(true);
		dossier.pane.set('documents');

		component.askZia('> passage\n\n');

		expect(dossier.pane()).toBe('chat');
		expect(chatStore.prefill).toHaveBeenCalledWith('> passage\n\n');
	});

	it('en mode Dossier, affiche les documents ouverts dans le volet des documents', () => {
		dossier.active.set(true);
		TestBed.tick();
		artifacts.isOpen.set(true);
		TestBed.tick();
		expect(dossier.viewerOpened).toHaveBeenCalledTimes(1);

		dossier.viewerClosed.mockClear();
		artifacts.isOpen.set(false);
		TestBed.tick();
		expect(dossier.viewerClosed).toHaveBeenCalledTimes(1);
	});

	it('ajoute les fichiers collés et ignore un collage sans fichier', () => {
		const pasted = files('note.pdf');
		const paste = {preventDefault: jest.fn(), clipboardData: {files: pasted}} as unknown as ClipboardEvent;
		component.onPaste(paste);
		expect(paste.preventDefault).toHaveBeenCalled();
		expect(chatStore.addAttachments).toHaveBeenCalledWith(pasted);

		const text = {preventDefault: jest.fn(), clipboardData: {files: []}} as unknown as ClipboardEvent;
		component.onPaste(text);
		expect(text.preventDefault).not.toHaveBeenCalled();
		expect(chatStore.addAttachments).toHaveBeenCalledTimes(1);
	});

	it('signale le survol d’un glisser-déposer et ajoute les fichiers déposés', () => {
		component.onDragOver(dragEvent());
		expect(component.isDragOver()).toBe(true);
		component.onDragLeave(dragEvent());
		expect(component.isDragOver()).toBe(false);

		const dropped = files('a.pdf', 'b.docx');
		component.onDragOver(dragEvent());
		component.onDrop(dragEvent(dropped));

		expect(component.isDragOver()).toBe(false);
		expect(chatStore.addAttachments).toHaveBeenCalledWith(dropped);
		component.onDrop(dragEvent());
		expect(chatStore.addAttachments).toHaveBeenCalledTimes(1);
	});

	it('place le panneau des sources en surcouche sur écran étroit, hors mode Dossier', () => {
		const overlay = (): boolean => (component as unknown as {panelOverlay: () => boolean}).panelOverlay();
		viewer.open(aSource({documentId: 'doc-1'}));
		expect(overlay()).toBe(false);

		narrowScreen.next({matches: true, breakpoints: {}});
		expect(overlay()).toBe(true);

		viewer.close();
		expect(overlay()).toBe(false);

		viewer.open(aSource({documentId: 'doc-1'}));
		expect(overlay()).toBe(true);
		dossier.active.set(true);
		expect(overlay()).toBe(false);
	});

	it('en mode Dossier, signale au dossier chaque source ouverte puis la fermeture de la visionneuse', () => {
		viewer.open(aSource({documentId: 'doc-1'}));
		TestBed.tick();
		expect(dossier.viewerOpened).not.toHaveBeenCalled();

		dossier.active.set(true);
		TestBed.tick();
		expect(dossier.viewerOpened).toHaveBeenCalledTimes(1);

		viewer.open(aSource({documentId: 'doc-2'}));
		TestBed.tick();
		expect(dossier.viewerOpened).toHaveBeenCalledTimes(2);

		dossier.viewerClosed.mockClear();
		viewer.close();
		TestBed.tick();
		expect(dossier.viewerClosed).toHaveBeenCalledTimes(1);
	});

	describe('largeur du panneau des sources', () => {
		const KEY = 'zco.sourceViewer.width';
		const viewerWidth = (chat: ChatComponent): WritableSignal<number | null> => (chat as unknown as {viewerWidth: WritableSignal<number | null>}).viewerWidth;
		const create = (): ChatComponent => {
			const chat = TestBed.runInInjectionContext(() => new ChatComponent());
			TestBed.tick();
			return chat;
		};

		afterEach(() => localStorage.clear());

		it('reprend la largeur enregistrée, si elle est valide', () => {
			localStorage.setItem(KEY, '640');
			expect(viewerWidth(create())()).toBe(640);

			localStorage.setItem(KEY, '100');
			expect(viewerWidth(create())()).toBeNull();

			localStorage.setItem(KEY, 'large');
			expect(viewerWidth(create())()).toBeNull();
		});

		it('enregistre la largeur choisie et l’oublie au retour à la largeur par défaut', () => {
			viewerWidth(component).set(700);
			TestBed.tick();
			expect(localStorage.getItem(KEY)).toBe('700');

			viewerWidth(component).set(null);
			TestBed.tick();
			expect(localStorage.getItem(KEY)).toBeNull();
		});

		it('conserve à part la largeur du chat en mode Dossier', () => {
			const CHAT_KEY = 'zco.dossier.chatWidth';
			const chatWidth = (chat: ChatComponent): WritableSignal<number | null> => (chat as unknown as {chatWidth: WritableSignal<number | null>}).chatWidth;
			localStorage.setItem(CHAT_KEY, '480');
			const chat = create();
			expect(chatWidth(chat)()).toBe(480);
			expect(viewerWidth(chat)()).toBeNull();

			chatWidth(chat).set(520);
			TestBed.tick();
			expect(localStorage.getItem(CHAT_KEY)).toBe('520');
			expect(localStorage.getItem(KEY)).toBeNull();
		});
	});
});
