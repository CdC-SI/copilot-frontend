import {ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, inject, input, output, untracked, viewChild} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatButton} from '@angular/material/button';
import {MatError, MatFormField, MatHint, MatLabel} from '@angular/material/form-field';
import {MatInput} from '@angular/material/input';
import {ErrorStateMatcher, ShowOnDirtyErrorStateMatcher} from '@angular/material/core';
import {ObButtonDirective} from '@oblique/oblique';
import {TranslatePipe} from '@ngx-translate/core';
import {TRANSLATION_ERROR_TYPES, TranslationErrorType} from '../../model/translation-feedback';
import {FEEDBACK_TEXT_MAX_LENGTH} from '../../model/feedback';

/** Correction saisie pour le passage surligné. */
export interface TranslationCorrection {
	errorType: TranslationErrorType;
	correction?: string;
	comment?: string;
}

/** Fenêtre de correction d'un passage de traduction : type d'erreur (obligatoire), correction et commentaire. */
@Component({
	selector: 'zco-translation-correction',
	templateUrl: './translation-correction.component.html',
	styleUrl: './translation-correction.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	// Texte trop long signalé dès la saisie (le backend le refuserait).
	providers: [{provide: ErrorStateMatcher, useClass: ShowOnDirtyErrorStateMatcher}],
	imports: [ReactiveFormsModule, MatFormField, MatLabel, MatHint, MatError, MatInput, MatButton, ObButtonDirective, TranslatePipe],
	host: {
		role: 'dialog',
		'aria-labelledby': 'translation-correction-title',
		'(keydown.escape)': 'cancel($event)'
	}
})
export class TranslationCorrectionComponent {
	/** Passage surligné (peut n'être qu'une espace : omission). */
	readonly segment = input.required<string>();
	/** Envoi en cours : Valider est désactivé. */
	readonly submitting = input(false);
	readonly submitted = output<TranslationCorrection>();
	readonly cancelled = output<void>();
	readonly errorTypes = TRANSLATION_ERROR_TYPES;
	readonly maxLength = FEEDBACK_TEXT_MAX_LENGTH;
	readonly form = new FormGroup({
		errorType: new FormControl<TranslationErrorType | null>(null, Validators.required),
		correction: new FormControl('', {nonNullable: true, validators: Validators.maxLength(FEEDBACK_TEXT_MAX_LENGTH)}),
		comment: new FormControl('', {nonNullable: true, validators: Validators.maxLength(FEEDBACK_TEXT_MAX_LENGTH)})
	});
	readonly errorType = toSignal(this.form.controls.errorType.valueChanges, {initialValue: null});
	private readonly typeSelect = viewChild.required<ElementRef<HTMLSelectElement>>('typeSelect');
	private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

	constructor() {
		// Nouveau passage : formulaire vide, fenêtre entièrement visible dans le fil et focus sur le type d'erreur.
		afterRenderEffect(() => {
			this.segment();
			untracked(() => {
				this.form.reset();
				this.host.nativeElement.scrollIntoView?.({block: 'nearest'});
				this.typeSelect().nativeElement.focus({preventScroll: true});
			});
		});
		// L'aide du type choisi agrandit la fenêtre : elle reste entièrement visible.
		afterRenderEffect(() => {
			this.errorType();
			untracked(() => this.host.nativeElement.scrollIntoView?.({block: 'nearest'}));
		});
	}

	submit(): void {
		const {errorType, correction, comment} = this.form.getRawValue();
		if (!errorType || this.form.invalid || this.submitting()) return;
		this.submitted.emit({errorType, correction: correction.trim() || undefined, comment: comment.trim() || undefined});
	}

	cancel(event?: Event): void {
		event?.stopPropagation();
		this.cancelled.emit();
	}
}
