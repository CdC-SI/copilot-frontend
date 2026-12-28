import {HttpErrorResponse, HttpStatusCode} from '@angular/common/http';
import {ChangeDetectionStrategy, Component, OnInit, inject} from '@angular/core';
import {DatePipe} from '@angular/common';
import {MatButton, MatIconButton} from '@angular/material/button';
import {MatDialog} from '@angular/material/dialog';
import {MatIcon} from '@angular/material/icon';
import {
	MatCell,
	MatCellDef,
	MatColumnDef,
	MatHeaderCell,
	MatHeaderCellDef,
	MatHeaderRow,
	MatHeaderRowDef,
	MatNoDataRow,
	MatRow,
	MatRowDef,
	MatTable
} from '@angular/material/table';
import {MatTooltip} from '@angular/material/tooltip';
import {TranslatePipe} from '@ngx-translate/core';
import {ObButtonDirective, ObNotificationService} from '@oblique/oblique';
import {ConfirmDialogComponent} from '../../shared/components/confirm-dialog/confirm-dialog.component';
import {SourceLanguage} from '../../shared/model/source-language';
import {LanguageNamePipe} from '../../shared/pipes/language-name.pipe';
import {SourceLanguageService} from '../../shared/services/source-language.service';
import {injectCurrentLang} from '../../shared/utils/language-name';
import {SourceLanguageEditDialogComponent, SourceLanguageEditDialogData} from './source-language-edit-dialog/source-language-edit-dialog.component';

/** Langues sources de traduction validées (F29) : liste, ajout, modification et suppression. */
@Component({
	selector: 'zco-source-languages',
	templateUrl: './source-languages.component.html',
	styleUrl: './source-languages.component.scss',
	changeDetection: ChangeDetectionStrategy.Eager,
	imports: [
		MatButton,
		ObButtonDirective,
		MatIcon,
		MatIconButton,
		MatTooltip,
		MatTable,
		MatColumnDef,
		MatHeaderCellDef,
		MatHeaderCell,
		MatCellDef,
		MatCell,
		MatHeaderRowDef,
		MatHeaderRow,
		MatRowDef,
		MatRow,
		MatNoDataRow,
		DatePipe,
		LanguageNamePipe,
		TranslatePipe
	]
})
export class SourceLanguagesComponent implements OnInit {
	readonly displayedColumns = ['language', 'validatedOn', 'remark', 'actions'];
	languages: SourceLanguage[] = [];
	readonly lang = injectCurrentLang();
	private readonly sourceLanguageService = inject(SourceLanguageService);
	private readonly dialog = inject(MatDialog);
	private readonly notif = inject(ObNotificationService);

	ngOnInit(): void {
		this.reload();
	}

	reload(): void {
		this.sourceLanguageService.getAll().subscribe({
			next: languages => (this.languages = languages),
			error: () => this.notif.error('admin.sourceLanguages.load.error')
		});
	}

	/** Ajout (sans `language`) ou modification. */
	openDialog(language?: SourceLanguage): void {
		this.dialog
			.open<SourceLanguageEditDialogComponent, SourceLanguageEditDialogData, SourceLanguage>(SourceLanguageEditDialogComponent, {
				width: '500px',
				data: language ? {language} : {existingCodes: this.languages.map(({code}) => code)}
			})
			.afterClosed()
			.subscribe(result => {
				if (!result) return;
				const action = language ? 'update' : 'create';
				const call$ = language
					? this.sourceLanguageService.update(result.code, {validatedOn: result.validatedOn, remark: result.remark})
					: this.sourceLanguageService.create(result);
				call$.subscribe({
					next: () => {
						this.notif.success(`admin.sourceLanguages.${action}.success`);
						this.reload();
					},
					error: (error: unknown) =>
						this.notif.error(
							error instanceof HttpErrorResponse && error.status === HttpStatusCode.Conflict
								? 'admin.sourceLanguages.create.conflict'
								: `admin.sourceLanguages.${action}.error`
						)
				});
			});
	}

	delete(language: SourceLanguage): void {
		this.dialog
			.open(ConfirmDialogComponent, {
				width: '400px',
				data: {title: 'admin.sourceLanguages.delete.confirm.title', content: 'admin.sourceLanguages.delete.confirm.content', type: 'warning'}
			})
			.afterClosed()
			.subscribe((confirmed: boolean) => {
				if (!confirmed) return;
				this.sourceLanguageService.delete(language.code).subscribe({
					next: () => {
						this.notif.success('admin.sourceLanguages.delete.success');
						this.reload();
					},
					error: () => this.notif.error('admin.sourceLanguages.delete.error')
				});
			});
	}
}
