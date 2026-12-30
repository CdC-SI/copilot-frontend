import {ChangeDetectionStrategy, Component, inject} from '@angular/core';
import {formatDate} from '@angular/common';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatButton} from '@angular/material/button';
import {MatOption} from '@angular/material/core';
import {MatDatepicker, MatDatepickerInput, MatDatepickerToggle} from '@angular/material/datepicker';
import {MAT_DIALOG_DATA, MatDialogActions, MatDialogContent, MatDialogRef, MatDialogTitle} from '@angular/material/dialog';
import {MatError, MatFormField, MatLabel, MatSuffix} from '@angular/material/form-field';
import {MatInput} from '@angular/material/input';
import {MatSelect} from '@angular/material/select';
import {TranslatePipe, TranslateService} from '@ngx-translate/core';
import {ObButtonDirective, ObMatErrorDirective} from '@oblique/oblique';
import {SourceLanguage} from '../../../shared/model/source-language';
import {ISO_639_1_CODES, languageName} from '../../../shared/utils/language-name';

export interface SourceLanguageEditDialogData {
	/** Langue modifiée ; absente : ajout. */
	language?: SourceLanguage;
	/** Ajout : codes déjà présents, exclus de la liste proposée. */
	existingCodes?: string[];
}

/** Ajout ou modification d'une langue source validée (le code n'est pas modifiable) ; renvoie la langue saisie. */
@Component({
	selector: 'zco-source-language-edit-dialog',
	templateUrl: './source-language-edit-dialog.component.html',
	styleUrl: './source-language-edit-dialog.component.scss',
	changeDetection: ChangeDetectionStrategy.Eager,
	imports: [
		MatDialogTitle,
		MatDialogContent,
		MatDialogActions,
		ReactiveFormsModule,
		MatFormField,
		MatLabel,
		MatError,
		ObMatErrorDirective,
		MatSelect,
		MatOption,
		MatInput,
		MatDatepickerInput,
		MatDatepickerToggle,
		MatDatepicker,
		MatSuffix,
		MatButton,
		ObButtonDirective,
		TranslatePipe
	]
})
export class SourceLanguageEditDialogComponent {
	readonly data = inject<SourceLanguageEditDialogData>(MAT_DIALOG_DATA);
	readonly isEdit = !!this.data.language;
	/** Langues ISO 639-1, triées par nom dans la langue de l'interface. */
	readonly options = languageOptions(inject(TranslateService).getCurrentLang(), this.data.existingCodes ?? []);
	readonly form = new FormGroup({
		code: new FormControl({value: this.data.language?.code ?? '', disabled: this.isEdit}, {nonNullable: true, validators: Validators.required}),
		validatedOn: new FormControl<Date | null>(this.data.language ? parseIsoDate(this.data.language.validatedOn) : null, Validators.required),
		remark: new FormControl(this.data.language?.remark ?? '', {nonNullable: true, validators: Validators.maxLength(500)})
	});
	private readonly ref = inject<MatDialogRef<SourceLanguageEditDialogComponent, SourceLanguage>>(MatDialogRef);

	cancel(): void {
		this.ref.close();
	}

	submit(): void {
		if (this.form.invalid) return;
		const {code, validatedOn, remark} = this.form.getRawValue();
		this.ref.close({code, validatedOn: formatDate(validatedOn, 'yyyy-MM-dd', 'en-US'), remark: remark.trim() || null});
	}
}

function languageOptions(locale: string, excluded: string[]): {code: string; name: string}[] {
	return ISO_639_1_CODES.filter(code => !excluded.includes(code))
		.map(code => ({code, name: languageName(code, locale)}))
		.sort((a, b) => a.name.localeCompare(b.name, locale));
}

/** Date locale d'une date ISO `yyyy-MM-dd`. */
function parseIsoDate(date: string): Date {
	const [year, month, day] = date.split('-').map(Number);
	return new Date(year, month - 1, day);
}
