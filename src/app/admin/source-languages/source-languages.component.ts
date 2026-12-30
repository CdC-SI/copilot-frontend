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
import {Observable, catchError, forkJoin, map, of} from 'rxjs';
import {ConfirmDialogComponent} from '../../shared/components/confirm-dialog/confirm-dialog.component';
import {SourceLanguage} from '../../shared/model/source-language';
import {LanguageNamePipe} from '../../shared/pipes/language-name.pipe';
import {SourceLanguageService} from '../../shared/services/source-language.service';
import {downloadBlob} from '../../shared/utils/file-download.utils';
import {ISO_639_1_CODES, injectCurrentLang} from '../../shared/utils/language-name';
import {SourceLanguageEditDialogComponent, SourceLanguageEditDialogData} from './source-language-edit-dialog/source-language-edit-dialog.component';

/** Nom du fichier d'export, relu par l'import (reprise de la liste dans un autre environnement). */
export const SOURCE_LANGUAGES_FILE = 'zia-langues-sources.json';

/** Langues sources de traduction validées (F29) : liste, ajout, modification, suppression, export et import JSON. */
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

	exportLanguages(): void {
		const content = this.languages.map(({code, validatedOn, remark}) => ({code, validatedOn, remark: remark ?? null}));
		downloadBlob(new Blob([JSON.stringify(content, null, 2)], {type: 'application/json'}), SOURCE_LANGUAGES_FILE);
	}

	/** Import d'un export : ajoute les langues absentes, met à jour celles qui diffèrent ; aucune langue n'est retirée. */
	async importLanguages(event: Event): Promise<void> {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		const imported = parseSourceLanguages(await file.text());
		if (!imported) {
			this.notif.error('admin.sourceLanguages.import.invalid');
			return;
		}
		const existing = new Map(this.languages.map(language => [language.code, language]));
		const calls: Observable<boolean>[] = imported
			.filter(language => !sameLanguage(language, existing.get(language.code)))
			.map(language =>
				(existing.has(language.code)
					? this.sourceLanguageService.update(language.code, {validatedOn: language.validatedOn, remark: language.remark})
					: this.sourceLanguageService.create(language)
				).pipe(
					map(() => true),
					catchError(() => of(false))
				)
			);
		if (!calls.length) {
			this.notif.info('admin.sourceLanguages.import.unchanged');
			return;
		}
		forkJoin(calls).subscribe(results => {
			const failed = results.filter(ok => !ok).length;
			if (failed) this.notif.error({message: 'admin.sourceLanguages.import.error', messageParams: {failed, count: results.length}});
			else this.notif.success({message: 'admin.sourceLanguages.import.success', messageParams: {count: results.length}});
			this.reload();
		});
	}
}

/** Langues d'un fichier d'export, ou `null` si le contenu n'en est pas un (JSON, code ISO 639-1, date, remarque, doublon). */
function parseSourceLanguages(text: string): SourceLanguage[] | null {
	let content: unknown;
	try {
		content = JSON.parse(text);
	} catch {
		return null;
	}
	if (!Array.isArray(content)) return null;
	const languages = content.map(toSourceLanguage).filter((language): language is SourceLanguage => !!language);
	const valid = languages.length === content.length && new Set(languages.map(({code}) => code)).size === languages.length;
	return valid ? languages : null;
}

function toSourceLanguage(item: unknown): SourceLanguage | null {
	if (!item || typeof item !== 'object') return null;
	const {code, validatedOn, remark} = item as Record<string, unknown>;
	const validRemark = remark === undefined || remark === null || (typeof remark === 'string' && remark.length <= 500);
	if (typeof code !== 'string' || !ISO_639_1_CODES.includes(code) || !isIsoDate(validatedOn) || !validRemark) return null;
	return {code, validatedOn, remark: typeof remark === 'string' ? remark.trim() || null : null};
}

function isIsoDate(value: unknown): value is string {
	if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	// Aller-retour : rejette les dates hors calendrier (2026-02-30) que Date normaliserait.
	const date = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function sameLanguage(language: SourceLanguage, current?: SourceLanguage): boolean {
	return !!current && current.validatedOn === language.validatedOn && (current.remark ?? null) === language.remark;
}
