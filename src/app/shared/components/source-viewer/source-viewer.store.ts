import {Injectable, computed, signal} from '@angular/core';
import {Observable} from 'rxjs';
import {MessageSource} from '../../model/chat-history';

/**
 * Contenu du panneau des sources :
 * - `source` : source d'une réponse, résolue par le backend (`/api/source-documents/{documentId}`) ;
 * - `file` : document déjà identifié (corpus personnel), chargé par `load`.
 */
export type SourceViewerTarget = {kind: 'source'; source: MessageSource} | ({kind: 'file'} & ViewerFile);

/** Fichier ouvert dans le panneau : titre (nom du fichier) et chargement de son contenu. */
export interface ViewerFile {
	title: string;
	load: () => Observable<Blob>;
	/** Identifiant du fichier dans la liste qui l'a ouvert (focus au retour à cette liste). */
	key?: string;
}

interface SourceViewerState {
	target: SourceViewerTarget | null;
	/** Éléments parcourus par précédent / suivant (sources de la réponse, citées d'abord, ou fichiers d'une liste). */
	items: SourceViewerTarget[];
	index: number;
	/** Réponse d'origine (`clientId` du message) : ses sources mises à jour (streaming) sont reprises. */
	owner?: string;
}

/**
 * État du panneau latéral des sources, fourni par la page qui l'affiche (chat, corpus). Les composants partagés
 * l'injectent en option : sans panneau, ils gardent leur comportement d'origine (téléchargement, lien externe).
 */
@Injectable()
export class SourceViewerStore {
	readonly target = computed(() => this.state().target);
	readonly isOpen = computed(() => !!this.state().target);
	readonly position = computed(() => ({current: this.state().index + 1, total: this.state().items.length}));
	readonly hasPrevious = computed(() => this.state().index > 0);
	readonly hasNext = computed(() => this.state().index < this.state().items.length - 1);
	/** Réponse dont une source est affichée (`clientId`), sinon `null`. */
	readonly owner = computed(() => this.state().owner ?? null);
	private readonly state = signal<SourceViewerState>({target: null, items: [], index: 0});
	/** Élément à qui rendre le focus à la fermeture (déclencheur de l'ouverture). */
	private returnFocus?: HTMLElement;

	/** Une source s'ouvre dans le panneau si le backend peut la résoudre (identifiant du chunk, de la pièce jointe…). */
	static canOpen(source: MessageSource | undefined): boolean {
		return !!source?.documentId;
	}

	/**
	 * Ouvre une source ; `sources` (sources de la même réponse) alimente la navigation précédent / suivant et
	 * `owner` identifie la réponse pour suivre ses sources (`syncSources`).
	 */
	open(source: MessageSource, sources: MessageSource[] = [source], owner?: string): void {
		if (!SourceViewerStore.canOpen(source)) return;
		const navigable = sources.filter(s => SourceViewerStore.canOpen(s));
		let index = navigable.indexOf(source);
		if (index < 0) index = navigable.findIndex(s => sameSource(s, source));
		const items = index < 0 ? [source] : navigable;
		this.openItems(
			items.map(s => ({kind: 'source', source: s})),
			Math.max(index, 0),
			owner
		);
	}

	openFile(title: string, load: () => Observable<Blob>): void {
		this.openFiles([{title, load}], 0);
	}

	/** Ouvre le fichier `index` de `files`, parcourus ensuite par précédent / suivant. */
	openFiles(files: ViewerFile[], index: number): void {
		if (!files[index]) return;
		this.openItems(
			files.map(file => ({kind: 'file', ...file})),
			index
		);
	}

	/**
	 * Sources à jour de la réponse `owner` (nouvelles citations pendant le streaming) : la navigation les reprend,
	 * la source affichée reste la même (pas de rechargement).
	 */
	syncSources(owner: string, sources: MessageSource[]): void {
		const state = this.state();
		if (state.target?.kind !== 'source' || state.owner !== owner) return;
		const navigable = sources.filter(s => SourceViewerStore.canOpen(s));
		const current = state.target.source;
		const index = navigable.findIndex(s => sameSource(s, current));
		const unchanged = navigable.length === state.items.length && navigable.every((s, i) => isSource(state.items[i], s));
		if (index < 0 || unchanged) return;
		this.state.set({...state, items: navigable.map(s => ({kind: 'source', source: s})), index});
	}

	previous(): void {
		this.move(-1);
	}

	next(): void {
		this.move(1);
	}

	/** @param restoreFocus `false` : la page place elle-même le focus (retour à une liste, par exemple). */
	close(restoreFocus = true): void {
		if (!this.isOpen()) return;
		this.state.set({target: null, items: [], index: 0});
		const element = this.returnFocus;
		this.returnFocus = undefined;
		if (restoreFocus && element?.isConnected) setTimeout(() => element.focus());
	}

	private move(step: number): void {
		const {items, index} = this.state();
		const next = index + step;
		if (next < 0 || next >= items.length) return;
		this.state.update(state => ({...state, target: items[next], index: next}));
	}

	private openItems(items: SourceViewerTarget[], index: number, owner?: string): void {
		this.rememberFocus();
		this.state.set({target: items[index], items, index, owner});
	}

	/** Déclencheur de chaque ouverture (pastille, bouton) ; précédent / suivant ne le modifient pas. */
	private rememberFocus(): void {
		const active = document.activeElement;
		this.returnFocus = active instanceof HTMLElement && active !== document.body ? active : undefined;
	}
}

function isSource(item: SourceViewerTarget, source: MessageSource): boolean {
	return item.kind === 'source' && item.source === source;
}

/** Même source : même chunk et même numéro de citation (objets recréés par le streaming). */
function sameSource(a: MessageSource, b: MessageSource): boolean {
	return a.documentId === b.documentId && a.citation === b.citation;
}
