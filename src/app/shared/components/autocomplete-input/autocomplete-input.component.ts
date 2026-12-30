import {
	AfterViewInit,
	ChangeDetectionStrategy,
	ChangeDetectorRef,
	Component,
	ElementRef,
	EventEmitter,
	Input,
	OnDestroy,
	OnInit,
	Output,
	ViewChild,
	inject
} from '@angular/core';
import {Observable, Subject, debounceTime, of} from 'rxjs';
import {ControlValueAccessor, FormControl, FormsModule, NG_VALUE_ACCESSOR, ReactiveFormsModule, Validators} from '@angular/forms';
import {HighlightTextPipe} from '../../pipes/highlight-text.pipe';
import {CdkTextareaAutosize} from '@angular/cdk/text-field';
import {MatAutocomplete, MatAutocompleteOrigin, MatAutocompleteTrigger} from '@angular/material/autocomplete';
import {MatIconButton} from '@angular/material/button';
import {MatTooltip} from '@angular/material/tooltip';
import {MatIcon} from '@angular/material/icon';
import {MatOption} from '@angular/material/core';
import {AsyncPipe} from '@angular/common';
import {TranslatePipe} from '@ngx-translate/core';

/** Sens de parcours de l'historique des questions dans la saisie (↑ : plus ancienne, ↓ : plus récente). */
export type HistoryDirection = 'previous' | 'next';

@Component({
	selector: 'ut-autocomplete-input',
	changeDetection: ChangeDetectionStrategy.OnPush,
	templateUrl: './autocomplete-input.component.html',
	styleUrls: ['./autocomplete-input.component.scss'],
	providers: [
		{
			provide: NG_VALUE_ACCESSOR,
			useExisting: AutocompleteInputComponent,
			multi: true
		},
		HighlightTextPipe
	],
	imports: [
		CdkTextareaAutosize,
		FormsModule,
		MatAutocompleteTrigger,
		MatAutocompleteOrigin,
		ReactiveFormsModule,
		MatIconButton,
		MatTooltip,
		MatIcon,
		MatAutocomplete,
		MatOption,
		AsyncPipe,
		TranslatePipe
	]
})
export class AutocompleteInputComponent<T> implements OnInit, ControlValueAccessor, OnDestroy, AfterViewInit {
	@Input() i18nLabel: string;
	@Input() required = true;
	@Input() minLength = 0;

	@Input() optionService: (searchText: string) => Observable<T[]>;
	@Input() inputLabelFn: (value: T) => string;
	@Input() optionLabelFn: (value: T) => string;

	@Output() readonly optionSelected = new EventEmitter<T>();
	@Output() readonly inputChange = new EventEmitter<string>();
	@Output() readonly attachmentsSelected = new EventEmitter<File[]>();
	@Output() readonly submitMessage = new EventEmitter<void>();
	/**
	 * ↑ ou ↓ sans modificateur : le parent peut rappeler une question (preventDefault s'il le fait). `atEdge` : curseur
	 * en début (↑) ou en fin (↓) de saisie, sinon la flèche déplace normalement le curseur (lignes visuelles comprises).
	 */
	@Output() readonly historyKey = new EventEmitter<{direction: HistoryDirection; atEdge: boolean; event: KeyboardEvent}>();

	@ViewChild('itemFilterInput', {static: true}) itemFilterInput: ElementRef;
	@ViewChild('autosize') autosize: CdkTextareaAutosize;
	@ViewChild(MatAutocompleteTrigger) trigger: MatAutocompleteTrigger;

	destroyed$ = new Subject<void>();
	formControl: FormControl;
	options: Observable<T[]> = of([]);
	_onTouched: () => void;
	_onChange: (p: T | string | null) => void;
	selected = false;
	private readonly highlightTextPipe = inject(HighlightTextPipe);
	private readonly cdr = inject(ChangeDetectorRef);

	ngOnInit(): void {
		this.buildForm();
	}

	ngAfterViewInit(): void {
		this.formControl.valueChanges.subscribe(value => {
			this._onChange(value);
			// Texte saisi uniquement : null (réinitialisation) ou option sélectionnée (objet) → chaîne vide.
			this.inputChange.emit(typeof value === 'string' ? value : '');
		});

		this.formControl.valueChanges.pipe(debounceTime(200)).subscribe(value => {
			this.options = value?.length > this.minLength ? this.optionService(value) : of([]);
			this.cdr.markForCheck();
		});
	}

	ngOnDestroy(): void {
		this.destroyed$.next();
		this.destroyed$.complete();
	}

	registerOnChange(fn: (p: T | string | null) => void): void {
		this._onChange = fn;
	}

	setDisabledState(isDisabled: boolean): void {
		if (isDisabled) {
			this.formControl.disable();
		} else {
			this.formControl.enable();
		}
	}

	registerOnTouched(fn: () => void): void {
		this._onTouched = fn;
	}

	writeValue(value: string): void {
		this.formControl.setValue(value);
	}

	getOptionLabel(option: T): string {
		const optionLbl = this.optionLabelFn(option);
		return this.highlightTextPipe.transform(optionLbl, this.formControl.value);
	}

	fireOptionSelected(value: T) {
		this.itemFilterInput.nativeElement.value = this.inputLabelFn(value);
		this.options = of([]);
		this.selected = !!value;
		this.optionSelected.emit(value);
		this._onChange(value);
	}

	buildForm() {
		this.formControl = new FormControl('', this.required ? Validators.required : null);
	}

	getProposalLabelFn(): (value: T) => string {
		return value => {
			return this.optionLabelFn(value) || (value as string);
		};
	}

	focus(): void {
		this.itemFilterInput.nativeElement.focus();
	}

	onKeydown(event: KeyboardEvent) {
		if (event.key === 'Enter' && !event.shiftKey) {
			event.preventDefault();
			this.submitMessage.emit();
			return;
		}
		const direction = this.historyDirection(event);
		if (!direction) return;
		const {value, selectionStart, selectionEnd} = this.itemFilterInput.nativeElement as HTMLTextAreaElement;
		const atEdge = direction === 'previous' ? selectionEnd === 0 : selectionStart === value.length;
		this.historyKey.emit({direction, atEdge, event});
		if (event.defaultPrevented) {
			// Le déclencheur a pu préparer l'ouverture de la liste : elle ne doit pas surgir sur la question rappelée.
			this.trigger?.closePanel();
			const textarea: HTMLTextAreaElement = this.itemFilterInput.nativeElement;
			textarea.setSelectionRange(textarea.value.length, textarea.value.length);
		}
	}

	onFilesChange(event: Event) {
		const input = event.target as HTMLInputElement;
		if (!input.files) return;
		this.attachmentsSelected.emit(Array.from(input.files));
		input.value = '';
	}

	private historyDirection(event: KeyboardEvent): HistoryDirection | null {
		// Composition IME : les flèches parcourent les candidats de la méthode de saisie.
		if (event.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || this.trigger?.panelOpen) return null;
		if (event.key === 'ArrowUp') return 'previous';
		return event.key === 'ArrowDown' ? 'next' : null;
	}
}
