import {
	ChangeDetectionStrategy,
	Component,
	DOCUMENT,
	HostListener,
	TemplateRef,
	ViewChild,
	computed,
	effect,
	inject,
	signal,
	untracked,
	viewChild
} from '@angular/core';
import {MatDialog, MatDialogContent, MatDialogTitle} from '@angular/material/dialog';
import {BreakpointObserver} from '@angular/cdk/layout';
import {toSignal} from '@angular/core/rxjs-interop';
import {map} from 'rxjs';
import {MatButton} from '@angular/material/button';
import {MatIcon} from '@angular/material/icon';
import {CdkScrollable} from '@angular/cdk/scrolling';
import {TranslatePipe} from '@ngx-translate/core';
import {ObColumnLayoutComponent} from '@oblique/oblique';
import {AlertBannerComponent} from '../shared/components/alert-banner/alert-banner.component';
import {UserAuthDialogService} from './services';
import {ChatStore} from './chat.store';
import {ChatConversationsStore} from './chat-conversations.store';
import {ChatGenerationStore} from './chat-generation.store';
import {ChatAttachmentsStore} from './chat-attachments.store';
import {ChatSidebarComponent} from './chat-sidebar/chat-sidebar.component';
import {ChatTimelineComponent} from './chat-timeline/chat-timeline.component';
import {ChatComposerComponent} from './chat-composer/chat-composer.component';
import {SourceViewerStore} from '../shared/components/source-viewer/source-viewer.store';
import {SourceViewerPanelComponent} from '../shared/components/source-viewer/source-viewer-panel.component';
import {PANEL_MIN_WIDTH, PanelResizerDirective} from '../shared/components/source-viewer/panel-resizer.directive';
import {DossierStore} from './dossier/dossier.store';
import {DossierHeaderComponent} from './dossier/dossier-header/dossier-header.component';
import {DossierDocumentsComponent} from './dossier/dossier-documents/dossier-documents.component';
import {ArtifactsStore} from './artifacts/artifacts.store';
import {ArtifactsPanelComponent} from './artifacts/artifacts-panel.component';
import {ContentPanelStore} from './content-panel/content-panel.store';
import {ContentPanelComponent} from './content-panel/content-panel.component';
import {KeyboardShortcutsDialogComponent} from '../shared/components/keyboard-shortcuts/keyboard-shortcuts-dialog.component';

const VIEWER_OVERLAY_QUERY = '(max-width: 1100px)';
const VIEWER_WIDTH_KEY = 'zco.sourceViewer.width';
const DOSSIER_CHAT_WIDTH_KEY = 'zco.dossier.chatWidth';

/**
 * Page de chat : mise en page (fil et panneau « Contenu » : liste, sources, pièces jointes et documents ; en mode Dossier, poste de travail de l'assuré avec le chat
 * en colonne secondaire), dépôt/collage de pièces jointes, raccourcis clavier et dialogues d'inscription.
 */
@Component({
	selector: 'zco-chat',
	templateUrl: './chat.component.html',
	styleUrls: ['./chat.component.scss'],
	changeDetection: ChangeDetectionStrategy.OnPush,
	providers: [ChatStore, ChatConversationsStore, ChatGenerationStore, ChatAttachmentsStore, SourceViewerStore, DossierStore, ArtifactsStore, ContentPanelStore],
	imports: [
		AlertBannerComponent,
		ObColumnLayoutComponent,
		ChatSidebarComponent,
		ChatTimelineComponent,
		ChatComposerComponent,
		SourceViewerPanelComponent,
		ArtifactsPanelComponent,
		ContentPanelComponent,
		DossierHeaderComponent,
		DossierDocumentsComponent,
		PanelResizerDirective,
		MatButton,
		MatIcon,
		MatDialogTitle,
		CdkScrollable,
		MatDialogContent,
		TranslatePipe
	]
})
export class ChatComponent {
	readonly isDragOver = signal(false);

	@ViewChild('userNotRegisteredTriesToChatDialog') userNotRegisteredDialog: TemplateRef<any>;
	@ViewChild('userPendingTriesToChatDialog') userPendingTriesToChatDialog: TemplateRef<any>;
	@ViewChild('johnDoeInfoDialog') johnDoeDialog: TemplateRef<any>;

	protected readonly store = inject(ChatStore);
	protected readonly viewer = inject(SourceViewerStore);
	protected readonly dossier = inject(DossierStore);
	protected readonly artifacts = inject(ArtifactsStore);
	protected readonly content = inject(ContentPanelStore);
	/** Panneau latéral affiché : les sources priment ; les documents (artefacts), puis la liste, réapparaissent à leur fermeture. */
	protected readonly sidePanel = this.content.view;
	/** Largeur choisie pour le panneau des sources (px, conservée d'une session à l'autre) ; `null` : par défaut. */
	protected readonly viewerWidth = signal<number | null>(readStoredWidth(inject(DOCUMENT).defaultView, VIEWER_WIDTH_KEY));
	/** Largeur choisie pour le chat en mode Dossier (px, conservée) ; `null` : par défaut. */
	protected readonly chatWidth = signal<number | null>(readStoredWidth(inject(DOCUMENT).defaultView, DOSSIER_CHAT_WIDTH_KEY));
	/** Panneau latéral ouvert en surcouche (mode classique, écran étroit) : fil inerte, focus confiné au panneau. */
	protected readonly panelOverlay = computed(() => this.sidePanel() !== null && this.narrow() && !this.dossier.active());
	/**
	 * Écran étroit (même seuil que `chat.component.scss`) : le panneau des sources recouvre le fil ; en mode Dossier,
	 * documents et chat s'affichent l'un ou l'autre.
	 */
	protected readonly narrow = toSignal(
		inject(BreakpointObserver)
			.observe(VIEWER_OVERLAY_QUERY)
			.pipe(map(state => state.matches)),
		{initialValue: false}
	);
	private readonly authDialogService = inject(UserAuthDialogService);
	private readonly dialog = inject(MatDialog);
	private readonly document = inject(DOCUMENT);
	private readonly conversationId = computed(() => this.store.currentConversation()?.conversationId ?? null);
	private readonly layout = viewChild(ObColumnLayoutComponent);

	constructor() {
		// Sources et documents appartiennent à la conversation : le panneau se ferme quand on en change.
		effect(() => {
			const conversationId = this.conversationId();
			untracked(() => {
				this.viewer.close();
				this.content.reset();
				this.artifacts.load(conversationId);
			});
		});
		// Mode Dossier : l'historique se replie (toujours accessible par sa poignée) et se rouvre au retour.
		effect(() => {
			const layout = this.layout();
			const active = this.dossier.active();
			untracked(() => layout?.leftCollapsed.set(active));
		});
		// Écran étroit : chaque source (ou la liste) s'affiche dans le volet des documents ; à la fermeture, retour au volet d'origine.
		effect(() => {
			const source = this.viewer.target();
			const open = (!!source || this.sidePanel() !== null) && this.dossier.active();
			untracked(() => (open ? this.dossier.viewerOpened() : this.dossier.viewerClosed()));
		});
		const view = inject(DOCUMENT).defaultView;
		effect(() => storeWidth(view, VIEWER_WIDTH_KEY, this.viewerWidth()));
		effect(() => storeWidth(view, DOSSIER_CHAT_WIDTH_KEY, this.chatWidth()));
	}

	/**
	 * Échap (sauf si une boîte de dialogue est ouverte) ferme d'abord le panneau des sources, puis celui des documents
	 * (hors édition), puis la liste du contenu, sinon arrête la génération en cours.
	 */
	@HostListener('document:keydown.escape')
	onEscape(): void {
		if (this.dialog.openDialogs.length > 0) return;
		if (this.viewer.isOpen()) {
			this.viewer.close();
		} else if (this.artifacts.isOpen() && !this.artifacts.draft()) {
			this.artifacts.close();
		} else if (this.sidePanel() === 'list') {
			this.content.close();
		} else if (this.store.isGenerating() && !this.store.isStopping()) {
			this.store.stopGeneration();
		}
	}

	/**
	 * Raccourcis globaux (F32, liste dans `KEYBOARD_SHORTCUTS`), hors boîte de dialogue ; Ctrl ou ⌘ :
	 * Maj+Échap : focus sur la saisie ; Ctrl+Maj+O : nouvelle conversation ; Ctrl+Maj+Retour arrière : modifier la
	 * dernière question ; Ctrl+/ (Maj admise pour les claviers où « / » en requiert) : liste des raccourcis.
	 */
	@HostListener('document:keydown', ['$event'])
	onShortcut(event: KeyboardEvent): void {
		if (event.defaultPrevented || event.altKey || this.dialog.openDialogs.length > 0) return;
		const command = event.ctrlKey || event.metaKey;
		if (!command && event.shiftKey && event.key === 'Escape') {
			// Panneau en surcouche retenu par un brouillon : le focus reste dans le panneau.
			if (!this.showChat()) return;
			(this.document.activeElement as HTMLElement | null)?.blur();
			this.store.focusRequests.next();
		} else if (command && event.shiftKey && event.key.toLowerCase() === 'o') {
			this.store.newChat();
		} else if (command && event.shiftKey && event.key === 'Backspace') {
			if (!this.showChat()) return;
			this.store.editRequests.next();
		} else if (command && event.key === '/') {
			this.dialog.open(KeyboardShortcutsDialogComponent, {autoFocus: 'dialog'});
		} else {
			return;
		}
		event.preventDefault();
	}

	/**
	 * « Demander à ZIA » sur un passage : la question est préparée et rendue visible (panneau en surcouche fermé, volet
	 * chat du mode Dossier affiché sur écran étroit).
	 */
	askZia(prompt: string): void {
		this.showChat();
		this.store.prefill(prompt);
	}

	onPaste(event: ClipboardEvent): void {
		const files = Array.from(event.clipboardData?.files ?? []);
		if (files.length > 0) {
			event.preventDefault();
			this.store.addAttachments(files);
		}
	}

	onDragOver(event: DragEvent): void {
		event.preventDefault();
		this.isDragOver.set(true);
	}

	onDragLeave(event: DragEvent): void {
		event.preventDefault();
		this.isDragOver.set(false);
	}

	onDrop(event: DragEvent): void {
		event.preventDefault();
		this.isDragOver.set(false);
		const files = Array.from(event.dataTransfer?.files ?? []);
		if (files.length > 0) {
			this.store.addAttachments(files);
		}
	}

	/** Rend le fil visible : panneau en surcouche fermé, volet chat du mode Dossier affiché sur écran étroit. */
	/** @returns `false` si le panneau en surcouche n'a pas pu se fermer (brouillon de document) : le fil reste inerte. */
	private showChat(): boolean {
		if (this.panelOverlay()) this.content.close();
		if (this.dossier.active()) this.dossier.pane.set('chat');
		return !this.panelOverlay();
	}

	private showDialog() {
		this.authDialogService.showAuthDialog(this.userNotRegisteredDialog, this.johnDoeDialog, this.userPendingTriesToChatDialog);
	}
}

function readStoredWidth(view: Window | null, key: string): number | null {
	try {
		const width = Number(view?.localStorage.getItem(key));
		return width >= PANEL_MIN_WIDTH ? width : null;
	} catch {
		return null;
	}
}

function storeWidth(view: Window | null, key: string, width: number | null): void {
	try {
		if (width === null) view?.localStorage.removeItem(key);
		else view?.localStorage.setItem(key, String(width));
	} catch {
		// Stockage indisponible (navigation privée, quota) : la largeur vaut pour la session seulement.
	}
}
