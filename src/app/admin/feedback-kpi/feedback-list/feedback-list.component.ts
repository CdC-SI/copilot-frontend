import {ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked} from '@angular/core';
import {MatButton, MatIconButton} from '@angular/material/button';
import {MatCheckbox} from '@angular/material/checkbox';
import {MatIcon} from '@angular/material/icon';
import {MatPaginator, PageEvent} from '@angular/material/paginator';
import {MatProgressBar} from '@angular/material/progress-bar';
import {MatSort, MatSortHeader, Sort} from '@angular/material/sort';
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
import {DatePipe} from '@angular/common';
import {TranslatePipe} from '@ngx-translate/core';
import {ObButtonDirective, ObIconButtonDirective} from '@oblique/oblique';
import {FeedbackEntry, FeedbackStatus, FeedbackView} from '../../../shared/model/feedback';
import {FeedbackStatusSelectComponent} from '../feedback-status-select/feedback-status-select.component';
import {documentLabel, isPositive, languages} from '../feedback-entries';

/** Colonnes propres à chaque vue, entre le score et le statut. */
const VIEW_COLUMNS: Record<FeedbackView, string[]> = {
	ANSWERS: ['category', 'question', 'comment'],
	PASSAGES: ['category', 'segment', 'comment'],
	TRANSLATIONS: ['errorType', 'languages', 'segment', 'correction', 'comment'],
	SOURCES: ['document', 'category', 'comment', 'question']
};

/** Liste des feedbacks d'une vue : tri, pagination, sélection et changement de statut (unitaire ou en lot). */
@Component({
	selector: 'zco-feedback-list',
	templateUrl: './feedback-list.component.html',
	styleUrl: './feedback-list.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [
		MatTable,
		MatSort,
		MatSortHeader,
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
		MatCheckbox,
		MatPaginator,
		MatProgressBar,
		MatButton,
		MatIconButton,
		ObButtonDirective,
		ObIconButtonDirective,
		MatTooltip,
		MatIcon,
		FeedbackStatusSelectComponent,
		DatePipe,
		TranslatePipe
	]
})
export class FeedbackListComponent {
	readonly view = input.required<FeedbackView>();
	/** Lignes déjà filtrées et triées. */
	readonly rows = input.required<FeedbackEntry[]>();
	readonly sort = input.required<Sort>();
	readonly loading = input(false);
	/** Feedback ouvert dans le détail. */
	readonly selectedId = input<number | null>(null);
	readonly sortChange = output<Sort>();
	readonly opened = output<FeedbackEntry>();
	readonly statusChange = output<{entries: FeedbackEntry[]; status: FeedbackStatus}>();

	readonly pageSizes = [25, 50, 100];
	readonly pageSize = signal(25);
	readonly pageIndex = signal(0);
	readonly columns = computed(() => ['select', 'timestamp', 'score', ...VIEW_COLUMNS[this.view()], 'status', 'actions']);
	readonly page = computed(() => {
		const start = this.pageIndex() * this.pageSize();
		return this.rows().slice(start, start + this.pageSize());
	});
	/** Feedbacks cochés encore présents dans la liste. */
	readonly selection = computed(() => this.rows().filter(entry => this.checked().has(entry.id)));
	readonly allChecked = computed(() => this.page().length > 0 && this.page().every(entry => this.checked().has(entry.id)));
	readonly someChecked = computed(() => !this.allChecked() && this.page().some(entry => this.checked().has(entry.id)));

	readonly isPositive = isPositive;
	readonly documentLabel = documentLabel;
	readonly languages = languages;

	private readonly checked = signal<ReadonlySet<number>>(new Set());
	constructor() {
		effect(() => {
			this.view();
			untracked(() => this.clearSelection());
		});
		// Page du feedback ouvert (préc./suiv. depuis le détail) ; page ramenée dans les bornes quand la liste raccourcit.
		effect(() => {
			const rows = this.rows();
			const size = this.pageSize();
			const index = rows.findIndex(entry => entry.id === this.selectedId());
			untracked(() => {
				if (index >= 0) this.pageIndex.set(Math.floor(index / size));
				else this.pageIndex.update(page => Math.min(page, Math.max(0, Math.ceil(rows.length / size) - 1)));
			});
		});
	}

	isChecked(entry: FeedbackEntry): boolean {
		return this.checked().has(entry.id);
	}

	toggle(entry: FeedbackEntry): void {
		this.checked.update(checked => {
			const next = new Set(checked);
			if (!next.delete(entry.id)) next.add(entry.id);
			return next;
		});
	}

	/** Coche ou décoche toute la page. */
	toggleAll(): void {
		const all = this.allChecked();
		this.checked.update(checked => {
			const next = new Set(checked);
			for (const entry of this.page()) {
				if (all) next.delete(entry.id);
				else next.add(entry.id);
			}
			return next;
		});
	}

	clearSelection(): void {
		this.checked.set(new Set());
	}

	changeSelection(status: FeedbackStatus): void {
		this.statusChange.emit({entries: this.selection(), status});
		this.clearSelection();
	}

	changeStatus(entry: FeedbackEntry, status: FeedbackStatus): void {
		this.statusChange.emit({entries: [entry], status});
	}

	onPage({pageIndex, pageSize}: PageEvent): void {
		this.pageSize.set(pageSize);
		this.pageIndex.set(pageIndex);
	}
}
