import {CdkTrapFocus} from '@angular/cdk/a11y';
import {DatePipe, formatDate} from '@angular/common';
import {
	ChangeDetectionStrategy,
	Component,
	ElementRef,
	HostListener,
	LOCALE_ID,
	afterNextRender,
	computed,
	effect,
	inject,
	input,
	linkedSignal,
	untracked,
	viewChild
} from '@angular/core';
import {AbstractControl, FormControl, ReactiveFormsModule, ValidationErrors, Validators} from '@angular/forms';
import {MatButton, MatIconButton} from '@angular/material/button';
import {MatError, MatFormField, MatLabel} from '@angular/material/form-field';
import {MatIcon} from '@angular/material/icon';
import {MatInput} from '@angular/material/input';
import {MatOption, MatSelect} from '@angular/material/select';
import {MatTooltip} from '@angular/material/tooltip';
import {TranslatePipe, TranslateService} from '@ngx-translate/core';
import {SourceViewerStore} from '../../shared/components/source-viewer/source-viewer.store';
import {DossierDocument, DossierDocuments} from '../../shared/model/dossier';
import {DossierService} from '../../shared/services/dossier.service';
import {formatNavs, isValidNavs} from '../../shared/utils/navs';
import {ChatStore} from '../chat.store';
import {DossierStore} from './dossier.store';

const navsValidator = (control: AbstractControl<string>): ValidationErrors | null => (isValidNavs(control.value ?? '') ? null : {navs: true});

/**
 * Panneau « Dossier » de la conversation : saisie du NAVS, fiche de la personne et documents (ouverts dans le panneau
 * des sources, ou proposés comme sujet de question dans la saisie). Placé par la page de chat dans l'emplacement du
 * panneau des sources ; en surcouche (`overlay`), le focus reste dans le panneau.
 */
@Component({
	selector: 'zco-dossier-panel',
	templateUrl: './dossier-panel.component.html',
	styleUrl: './dossier-panel.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [
		ReactiveFormsModule,
		DatePipe,
		MatButton,
		MatIconButton,
		MatIcon,
		MatTooltip,
		MatFormField,
		MatLabel,
		MatError,
		MatInput,
		MatSelect,
		MatOption,
		TranslatePipe
	],
	hostDirectives: [CdkTrapFocus],
	host: {
		role: 'complementary',
		'[attr.aria-labelledby]': '"dossier-panel-title"'
	}
})
export class DossierPanelComponent {
	/** Panneau en surcouche du fil : le focus y est confiné. */
	readonly overlay = input(false);
	readonly navsCtrl = new FormControl('', {nonNullable: true, validators: [Validators.required, navsValidator]});
	readonly person = computed(() => {
		const person = this.store.person();
		return person.status === 'ready' ? person.value : null;
	});
	readonly documentList = computed(() => {
		const documents = this.store.documents();
		return documents.status === 'ready' ? documents.value : null;
	});
	/** Types présents dans la liste, pour le filtre (dans l'ordre d'apparition). */
	readonly types = computed(() => [...new Set((this.documentList()?.documents ?? []).map(document => document.type).filter((type): type is string => !!type))]);
	/** Type choisi, réinitialisé quand la liste change. */
	readonly typeFilter = linkedSignal<DossierDocuments | null, string | null>({source: this.documentList, computation: () => null});
	readonly visibleDocuments = computed(() => {
		const type = this.typeFilter();
		return (this.documentList()?.documents ?? []).filter(document => !type || document.type === type);
	});
	protected readonly store = inject(DossierStore);
	protected readonly formatNavs = formatNavs;
	private readonly chat = inject(ChatStore);
	private readonly viewer = inject(SourceViewerStore);
	private readonly service = inject(DossierService);
	private readonly translate = inject(TranslateService);
	private readonly locale = inject(LOCALE_ID);
	private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
	/** Conversation du NAVS saisi : la saisie est effacée quand la conversation change (pas celle créée par l'épinglage). */
	private draftFor?: string | null;

	constructor() {
		const focusTrap = inject(CdkTrapFocus, {self: true});
		effect(() => (focusTrap.enabled = this.overlay()));
		effect(() => {
			const conversationId = this.store.conversationId();
			untracked(() => {
				if (conversationId !== this.draftFor) this.navsCtrl.reset();
				this.draftFor = conversationId;
			});
		});
		afterNextRender(() => this.heading()?.nativeElement.focus({preventScroll: true}));
	}

	/** Échap dans le panneau le ferme (sans arrêter une génération en cours). */
	@HostListener('keydown.escape', ['$event'])
	onEscape(event: Event): void {
		event.stopPropagation();
		this.store.close();
	}

	submit(event: Event): void {
		event.preventDefault();
		this.navsCtrl.markAsTouched();
		if (this.navsCtrl.invalid) return;
		this.store.pin(formatNavs(this.navsCtrl.value.trim()));
		this.draftFor = this.store.conversationId();
	}

	remove(): void {
		this.navsCtrl.reset();
		this.store.unpin();
	}

	label(document: DossierDocument): string {
		return document.description || document.type || document.externalId;
	}

	/** Ouvre le PDF dans le panneau des sources (titre en `.pdf` : visionneuse PDF et nom du fichier téléchargé). */
	openDocument(document: DossierDocument): void {
		const conversationId = this.store.conversationId();
		if (!conversationId) return;
		this.viewer.openFile(`${this.label(document)}.pdf`, () => this.service.file(conversationId, document.externalId));
	}

	/**
	 * Prépare une question sur le document dans la saisie (sans l'envoyer), après fermeture d'un éventuel formulaire de
	 * suggestion qui masquerait la saisie ; en surcouche, le panneau se ferme.
	 */
	ask(document: DossierDocument): void {
		const date = document.date ? formatDate(document.date, 'dd.MM.yyyy', this.locale) : null;
		const params = {title: this.label(document), date, id: document.externalId};
		this.chat.closeForm();
		this.chat.searchCtrl.setValue(this.translate.instant(date ? 'dossier.document.askPrompt' : 'dossier.document.askPromptNoDate', params));
		if (this.overlay()) this.store.close(false);
		this.chat.focusRequests.next();
	}
}
