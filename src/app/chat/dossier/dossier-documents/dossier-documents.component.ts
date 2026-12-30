import {DatePipe, formatDate} from '@angular/common';
import {ChangeDetectionStrategy, Component, LOCALE_ID, computed, inject, linkedSignal, signal} from '@angular/core';
import {MatButton} from '@angular/material/button';
import {MatFormField, MatLabel, MatPrefix} from '@angular/material/form-field';
import {MatIcon} from '@angular/material/icon';
import {MatInput} from '@angular/material/input';
import {TranslatePipe, TranslateService} from '@ngx-translate/core';
import {SourceViewerStore} from '../../../shared/components/source-viewer/source-viewer.store';
import {DossierDocument, DossierDocuments} from '../../../shared/model/dossier';
import {DossierService} from '../../../shared/services/dossier.service';
import {ChatStore} from '../../chat.store';
import {DossierStore} from '../dossier.store';

/** Documents d'une année (`year` : `null` pour les documents sans date). */
export interface DocumentGroup {
	year: string | null;
	documents: DossierDocument[];
}

/**
 * Documents du dossier, zone principale du mode Dossier : recherche, filtre par type, regroupement par année et actions
 * par document (ouvrir dans la visionneuse, résumer, questionner dans le chat).
 */
@Component({
	selector: 'zco-dossier-documents',
	templateUrl: './dossier-documents.component.html',
	styleUrl: './dossier-documents.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [DatePipe, MatButton, MatIcon, MatFormField, MatLabel, MatPrefix, MatInput, TranslatePipe]
})
export class DossierDocumentsComponent {
	readonly list = computed(() => {
		const documents = this.store.documents();
		return documents.status === 'ready' ? documents.value : null;
	});
	/** Types présents, avec leur nombre de documents (dans l'ordre d'apparition). */
	readonly types = computed(() => {
		const counts = new Map<string, number>();
		for (const document of this.list()?.documents ?? []) {
			if (document.type) counts.set(document.type, (counts.get(document.type) ?? 0) + 1);
		}
		return [...counts].map(([type, count]) => ({type, count}));
	});
	readonly query = signal('');
	/** Type choisi, réinitialisé quand la liste change. */
	readonly typeFilter = linkedSignal<DossierDocuments | null, string | null>({source: this.list, computation: () => null});
	readonly groups = computed(() => {
		const type = this.typeFilter();
		const query = this.query().trim().toLowerCase();
		const groups: DocumentGroup[] = [];
		for (const document of this.list()?.documents ?? []) {
			if (type && document.type !== type) continue;
			if (query && !this.searchText(document).includes(query)) continue;
			const year = document.date?.slice(0, 4) ?? null;
			const group = groups.find(g => g.year === year);
			if (group) group.documents.push(document);
			else groups.push({year, documents: [document]});
		}
		return groups;
	});
	protected readonly store = inject(DossierStore);
	protected readonly chat = inject(ChatStore);
	private readonly viewer = inject(SourceViewerStore);
	private readonly service = inject(DossierService);
	private readonly translate = inject(TranslateService);
	private readonly locale = inject(LOCALE_ID);

	label(document: DossierDocument): string {
		return document.description || document.type || document.externalId;
	}

	/** Ouvre le PDF dans la visionneuse (titre en `.pdf` : visionneuse PDF et nom du fichier téléchargé). */
	open(document: DossierDocument): void {
		const conversationId = this.store.conversationId();
		if (!conversationId) return;
		this.viewer.openFile(`${this.label(document)}.pdf`, () => this.service.file(conversationId, document.externalId));
	}

	/** Demande aussitôt un résumé du document dans le chat. */
	summarize(document: DossierDocument): void {
		this.prepare(document, 'dossier.document.summarizePrompt');
		this.chat.send();
	}

	/** Prépare une question sur le document dans la saisie du chat (sans l'envoyer). */
	ask(document: DossierDocument): void {
		this.prepare(document, 'dossier.document.askPrompt');
		this.chat.focusRequests.next();
	}

	/** Saisie du chat préremplie (après fermeture d'un formulaire de suggestion qui la masquerait), chat affiché. */
	private prepare(document: DossierDocument, key: string): void {
		const date = document.date ? formatDate(document.date, 'dd.MM.yyyy', this.locale) : null;
		const params = {title: this.label(document), date, id: document.externalId};
		this.chat.closeForm();
		this.chat.searchCtrl.setValue(this.translate.instant(date ? key : `${key}NoDate`, params));
		this.store.pane.set('chat');
	}

	private searchText(document: DossierDocument): string {
		return [this.label(document), document.type, document.comment, document.date ? formatDate(document.date, 'dd.MM.yyyy', this.locale) : '']
			.join(' ')
			.toLowerCase();
	}
}
