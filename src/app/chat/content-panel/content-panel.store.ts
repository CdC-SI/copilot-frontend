import {Injectable, computed, effect, inject, signal, untracked} from '@angular/core';
import {SourceViewerStore} from '../../shared/components/source-viewer/source-viewer.store';
import {MessageSource} from '../../shared/model/chat-history';
import {ArtifactsStore} from '../artifacts/artifacts.store';
import {ChatAttachmentsStore} from '../chat-attachments.store';
import {ChatStore} from '../chat.store';

/** Vue du panneau latéral du chat : lecture d'une source ou d'une pièce jointe, d'un document, ou liste du contenu. */
export type ContentPanelView = 'viewer' | 'artifacts' | 'list';

/** Clé (`data-key`) d'une source de la liste qui s'ouvre dans le panneau : stable pendant le streaming. */
export function sourceKey(source: MessageSource): string {
	return `source:${source.documentId}:${source.citation ?? ''}`;
}

/**
 * Panneau « Contenu » du chat (F31) : la liste (documents, pièces jointes envoyées, sources d'une réponse) et la lecture
 * d'un élément (panneau des sources ou des documents), avec retour à la liste. Fermer l'élément lu (bouton, Échap)
 * ferme tout le panneau ; seul « Retour » ramène à la liste. Un document en cours d'édition n'est jamais fermé par le
 * panneau : son éditeur reste affiché jusqu'à l'enregistrement ou l'abandon du brouillon.
 */
@Injectable()
export class ContentPanelStore {
	/** Liste affichée, ou à laquelle revenir depuis l'élément lu. */
	readonly listOpen = signal(false);
	/** Vue affichée : la source (ou pièce jointe) prime sur le document, qui prime sur la liste. */
	readonly view = computed<ContentPanelView | null>(() => {
		if (this.viewer.isOpen()) return 'viewer';
		if (this.artifacts.isOpen()) return 'artifacts';
		return this.listOpen() ? 'list' : null;
	});
	/** Éléments de la conversation (documents et pièces jointes envoyées), pour le raccourci du composer. */
	readonly count = computed(() => this.artifacts.artifacts().length + this.attachments.sent().length);
	/** Réponse dont la liste montre les sources : la dernière dont une source a été ouverte (`clientId`). */
	readonly answerId = signal<string | null>(null);
	/**
	 * « Retour au contenu » proposé : élément ouvert depuis la liste, source d'une réponse ou document ouvert depuis le
	 * fil (pas un fichier du dossier, ouvert depuis sa propre liste).
	 */
	readonly canGoBack = computed(() => this.listOpen() || (this.viewer.isOpen() ? this.viewer.owner() !== null : this.artifacts.isOpen()));
	/** Élément de la liste lu au moment du retour (`data-key`) : il reprend le focus s'il y figure toujours. */
	readonly lastKey = signal<string | null>(null);
	private readonly viewer = inject(SourceViewerStore);
	private readonly artifacts = inject(ArtifactsStore);
	private readonly attachments = inject(ChatAttachmentsStore);
	private readonly chat = inject(ChatStore, {optional: true});
	/** Fermeture de l'élément lu demandée par « Retour » : la liste reste ouverte. */
	private returning = false;
	private returnFocus?: HTMLElement;

	constructor() {
		effect(() => {
			const owner = this.viewer.owner();
			if (owner) untracked(() => this.answerId.set(owner));
		});
		effect(() => {
			const reading = this.viewer.isOpen() || this.artifacts.isOpen();
			if (!reading) untracked(() => this.readerClosed());
		});
	}

	/** Ouvre la liste (raccourci du composer) ; le focus reviendra au déclencheur à la fermeture. */
	openList(): void {
		if (this.view() === null) this.rememberFocus();
		this.lastKey.set(null);
		this.listOpen.set(true);
	}

	/**
	 * Retour de l'élément lu à la liste, qui place le focus (élément lu s'il figure dans la liste, sinon son titre).
	 * Un document en cours d'édition reste affiché sous la source fermée.
	 */
	back(): void {
		if (!this.viewer.isOpen() && !this.artifacts.isOpen()) return;
		this.lastKey.set(this.readingKey());
		const keepDraft = this.hasDraft();
		this.returning = !keepDraft;
		this.listOpen.set(true);
		this.viewer.close(false);
		if (!keepDraft) this.artifacts.close(false);
	}

	/** Ferme tout le panneau ; le focus revient au déclencheur de la liste, sinon à la saisie. */
	close(): void {
		this.viewer.close();
		if (this.hasDraft()) return;
		this.artifacts.close();
		if (!this.listOpen()) return;
		this.listOpen.set(false);
		this.returning = false;
		const element = this.returnFocus;
		this.returnFocus = undefined;
		// Sans déclencheur (liste atteinte par « Retour »), le focus revient à la saisie.
		if (element?.isConnected) setTimeout(() => element.focus());
		else this.chat?.focusRequests.next();
	}

	/** Changement de conversation : la liste se ferme, sans rendre le focus (la saisie le reprend). */
	reset(): void {
		this.listOpen.set(false);
		this.answerId.set(null);
		this.returning = false;
		this.returnFocus = undefined;
	}

	/** Clé de l'élément lu : source ou fichier du panneau des sources (devant un document), sinon document affiché. */
	private readingKey(): string | null {
		const target = this.viewer.target();
		if (target) return target.kind === 'source' ? sourceKey(target.source) : (target.key ?? null);
		const id = this.artifacts.selectedId();
		return id ? `artifact:${id}` : null;
	}

	private hasDraft(): boolean {
		return this.artifacts.isOpen() && !!this.artifacts.draft();
	}

	private readerClosed(): void {
		if (this.returning) {
			this.returning = false;
		} else if (this.listOpen()) {
			this.close();
		}
	}

	private rememberFocus(): void {
		const active = document.activeElement;
		this.returnFocus = active instanceof HTMLElement && active !== document.body ? active : undefined;
	}
}
