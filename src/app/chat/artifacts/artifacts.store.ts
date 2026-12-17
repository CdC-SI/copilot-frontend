import {Injectable, computed, inject, signal} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {EMPTY, Observable, Subject, Subscription, catchError, finalize, map, switchMap} from 'rxjs';
import {Artifact, ArtifactFormat, artifactFileName} from '../../shared/model/artifact';
import {ArtifactService} from '../../shared/services/artifact.service';
import {SourceViewerStore} from '../../shared/components/source-viewer/source-viewer.store';
import {downloadBlob} from '../../shared/utils/file-download.utils';

/** Document affiché dans le panneau. */
export interface ArtifactDocument {
	status: 'loading' | 'ready' | 'error';
	artifact?: Artifact;
}

/** Brouillon de l'utilisateur ; `base` : version (`updatedAt`) éditée, pour signaler une modification de ZIA entre-temps. */
export interface ArtifactDraft {
	title: string;
	content: string;
	base: string;
}

interface ListRequest {
	conversationId: string;
	/** Ouvrir le document modifié en dernier (outil de ZIA). */
	openLatest: boolean;
}

/**
 * Panneau « Artefacts » du chat (F4b, F24b) : documents et présentations de la conversation courante, artefact ouvert,
 * brouillon d'édition (documents) et export. Fourni par la page de chat ; il partage la place du panneau des sources
 * (l'ouvrir ferme celui-ci).
 */
@Injectable()
export class ArtifactsStore {
	readonly artifacts = signal<Artifact[]>([]);
	readonly selectedId = signal<string | null>(null);
	readonly isOpen = computed(() => this.selectedId() !== null);
	readonly document = signal<ArtifactDocument | null>(null);
	readonly draft = signal<ArtifactDraft | null>(null);
	readonly saving = signal(false);
	readonly exporting = signal<ArtifactFormat | null>(null);
	private readonly service = inject(ArtifactService);
	private readonly viewer = inject(SourceViewerStore, {optional: true});
	private readonly lists = new Subject<ListRequest>();
	private conversationId: string | null = null;
	private documentRequest?: Subscription;
	private returnFocus?: HTMLElement;

	constructor() {
		this.lists
			.pipe(
				switchMap(request =>
					this.service.list(request.conversationId).pipe(
						map(artifacts => ({request, artifacts})),
						catchError(() => EMPTY)
					)
				),
				takeUntilDestroyed()
			)
			.subscribe(({request, artifacts}) => this.listed(request, artifacts));
	}

	/** Conversation affichée (`null` : nouvelle conversation) : le panneau se ferme et la liste est rechargée. */
	load(conversationId: string | null): void {
		this.conversationId = conversationId;
		this.reset();
		this.artifacts.set([]);
		if (conversationId) this.lists.next({conversationId, openLatest: false});
	}

	/** Un outil de ZIA a créé ou modifié un document de la conversation : il s'affiche, à jour. */
	changed(conversationId: string): void {
		if (conversationId === this.conversationId) this.lists.next({conversationId, openLatest: true});
	}

	/** Réponse relue après une reprise : la liste est mise à jour, sans changer le document affiché. */
	refresh(conversationId: string): void {
		if (conversationId === this.conversationId) this.lists.next({conversationId, openLatest: false});
	}

	open(id: string): void {
		if (!this.isOpen()) {
			const active = document.activeElement;
			this.returnFocus = active instanceof HTMLElement && active !== document.body ? active : undefined;
		}
		this.viewer?.close();
		this.select(id);
	}

	/** Ouvre le document modifié en dernier (raccourci du composer). */
	openLatest(): void {
		const artifacts = this.artifacts();
		if (artifacts.length > 0) this.open(latest(artifacts).id);
	}

	retry(): void {
		const id = this.selectedId();
		if (id) this.fetch(id, true);
	}

	close(): void {
		if (!this.isOpen()) return;
		this.reset();
		const element = this.returnFocus;
		this.returnFocus = undefined;
		if (element?.isConnected) setTimeout(() => element.focus());
	}

	startEdit(): void {
		const artifact = this.document()?.artifact;
		if (artifact) this.draft.set({title: artifact.title, content: artifact.content ?? '', base: artifact.updatedAt});
	}

	updateDraft(changes: Partial<Pick<ArtifactDraft, 'title' | 'content'>>): void {
		this.draft.update(draft => (draft ? {...draft, ...changes} : draft));
	}

	cancelEdit(): void {
		this.draft.set(null);
	}

	/** Enregistre le brouillon ; en cas d'échec (notification générique), il est conservé. */
	save(): void {
		const draft = this.draft();
		const id = this.selectedId();
		if (!draft || !id || !this.conversationId || this.saving()) return;
		this.saving.set(true);
		this.service
			.update(this.conversationId, id, {title: draft.title, content: draft.content})
			.pipe(finalize(() => this.saving.set(false)))
			.subscribe({
				next: artifact => {
					if (artifact.id !== this.selectedId()) return;
					// Une relecture en cours rapporterait la version d'avant l'enregistrement.
					this.documentRequest?.unsubscribe();
					// Brouillon modifié pendant l'enregistrement : il est conservé, sur la version enregistrée.
					this.draft.update(current => (current === draft ? null : current && {...current, base: artifact.updatedAt}));
					this.showDocument(artifact);
				},
				error: () => undefined
			});
	}

	export(format: ArtifactFormat): void {
		const artifact = this.document()?.artifact;
		if (!artifact || !this.conversationId || this.exporting()) return;
		this.exporting.set(format);
		this.service
			.export(this.conversationId, artifact.id, format)
			.pipe(finalize(() => this.exporting.set(null)))
			.subscribe({next: blob => downloadBlob(blob, artifactFileName(artifact.title, format)), error: () => undefined});
	}

	/** Aperçu PNG d'une diapositive de la présentation `id` (conversation courante). */
	slide(id: string, number: number): Observable<Blob> {
		return this.conversationId ? this.service.slide(this.conversationId, id, number) : EMPTY;
	}

	private listed(request: ListRequest, artifacts: Artifact[]): void {
		if (request.conversationId !== this.conversationId) return;
		this.artifacts.set(artifacts);
		const selected = this.selectedId();
		if (!request.openLatest || artifacts.length === 0) {
			// Document ouvert modifié entre-temps (outil dont le résultat n'a pas été reçu) : il est relu.
			const listed = artifacts.find(artifact => artifact.id === selected);
			if (listed && listed.updatedAt !== this.document()?.artifact?.updatedAt) this.fetch(listed.id, false);
			return;
		}
		// Pendant une édition, le document reste celui de l'utilisateur ; il est relu s'il a changé.
		const target = this.draft() && selected ? selected : latest(artifacts).id;
		if (target === selected) {
			this.fetch(target, false);
		} else {
			this.open(target);
		}
	}

	private select(id: string): void {
		if (id !== this.selectedId()) this.draft.set(null);
		this.selectedId.set(id);
		this.fetch(id, true);
	}

	/** @param showLoading `false` : relecture après un outil, le document reste affiché pendant le chargement. */
	private fetch(id: string, showLoading: boolean): void {
		const conversationId = this.conversationId;
		if (!conversationId) return;
		this.documentRequest?.unsubscribe();
		if (showLoading || this.document()?.artifact?.id !== id) this.document.set({status: 'loading'});
		this.documentRequest = this.service.get(conversationId, id).subscribe({
			next: artifact => this.showDocument(artifact),
			error: () => {
				if (this.document()?.status !== 'ready') this.document.set({status: 'error'});
			}
		});
	}

	private showDocument(artifact: Artifact): void {
		if (artifact.id !== this.selectedId()) return;
		this.document.set({status: 'ready', artifact});
		this.artifacts.update(list => list.map(item => (item.id === artifact.id ? {...item, title: artifact.title, updatedAt: artifact.updatedAt} : item)));
	}

	private reset(): void {
		this.documentRequest?.unsubscribe();
		this.selectedId.set(null);
		this.document.set(null);
		this.draft.set(null);
	}
}

/** Document modifié en dernier (instants ISO-8601 de précision variable : comparés en date). */
function latest(artifacts: Artifact[]): Artifact {
	return artifacts.reduce((a, b) => (Date.parse(b.updatedAt) > Date.parse(a.updatedAt) ? b : a));
}
