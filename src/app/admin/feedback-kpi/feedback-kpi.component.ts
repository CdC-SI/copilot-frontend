import {ChangeDetectionStrategy, Component, computed, inject, signal} from '@angular/core';
import {takeUntilDestroyed, toObservable, toSignal} from '@angular/core/rxjs-interop';
import {MatButton} from '@angular/material/button';
import {MatButtonToggle, MatButtonToggleGroup} from '@angular/material/button-toggle';
import {MatOption} from '@angular/material/core';
import {MatFormField, MatLabel} from '@angular/material/form-field';
import {MatSelect} from '@angular/material/select';
import {Sort} from '@angular/material/sort';
import {TranslatePipe} from '@ngx-translate/core';
import {ObButtonDirective, ObNotificationService} from '@oblique/oblique';
import {BehaviorSubject, EMPTY, combineLatest, forkJoin} from 'rxjs';
import {catchError, map, switchMap} from 'rxjs/operators';
import {FEEDBACK_VIEWS, FeedbackEntry, FeedbackStatus, FeedbackView} from '../../shared/model/feedback';
import {FeedbackService, TimeRange} from '../../shared/services/feedback.service';
import {FeedbackChartsComponent} from './feedback-charts/feedback-charts.component';
import {FeedbackDetailComponent} from './feedback-detail/feedback-detail.component';
import {
	FeedbackData,
	FeedbackFilters,
	FilterKey,
	NEW_COUNT_KEYS,
	StatusFilter,
	documentLabel,
	isSourceFeedback,
	languages,
	matchesFilters,
	sortValue,
	viewEntries
} from './feedback-entries';
import {FeedbackListComponent} from './feedback-list/feedback-list.component';

/** Filtre proposé par une vue, avec les valeurs présentes dans ses feedbacks. */
export interface FilterField {
	key: FilterKey;
	label: string;
	options: {value: string; label: string}[];
}

const DEFAULT_SORT: Sort = {active: 'timestamp', direction: 'desc'};

/** Changements de statut en cours d'un feedback. */
interface PendingStatus {
	/** Dernier statut confirmé par le backend. */
	confirmed: FeedbackStatus;
	/** Version du dernier changement demandé. */
	version: number;
	/** Requêtes en cours. */
	inFlight: number;
	/** Le dernier changement a échoué : son statut confirmé est affiché. */
	reverted: boolean;
}

/** Identifiants par requête de changement de statut, au plus (limite du backend). */
const STATUS_BATCH = 500;

/**
 * Administration des feedbacks : une vue par type (réponses, passages, traductions, sources) avec son nombre d'avis à
 * traiter, graphiques de la période, liste filtrable et panneau de détail pour enchaîner le traitement.
 */
@Component({
	selector: 'zco-feedback-kpi',
	templateUrl: './feedback-kpi.component.html',
	styleUrl: './feedback-kpi.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [
		MatButtonToggleGroup,
		MatButtonToggle,
		MatFormField,
		MatLabel,
		MatSelect,
		MatOption,
		MatButton,
		ObButtonDirective,
		FeedbackChartsComponent,
		FeedbackListComponent,
		FeedbackDetailComponent,
		TranslatePipe
	]
})
export class FeedbackKpiComponent {
	readonly ranges: TimeRange[] = ['7d', '30d', '90d', 'all'];
	readonly views = FEEDBACK_VIEWS;
	readonly statusFilters: StatusFilter[] = ['NEW', 'TREATED', 'OBSOLETE', 'ALL'];

	readonly range = signal<TimeRange>('30d');
	readonly view = signal<FeedbackView>('ANSWERS');
	readonly filters = signal<FeedbackFilters>({status: 'NEW'});
	readonly sort = signal<Sort>(DEFAULT_SORT);
	readonly selectedId = signal<number | null>(null);
	readonly loading = signal(true);

	/** Feedbacks de la vue sur la période, tous statuts. */
	readonly entries = computed(() => viewEntries(this.data(), this.view()));

	/** Feedbacks à traiter sur la période, par vue. */
	readonly newByView = computed(
		() =>
			Object.fromEntries(FEEDBACK_VIEWS.map(view => [view, viewEntries(this.data(), view).filter(entry => entry.status === 'NEW').length])) as Record<
				FeedbackView,
				number
			>
	);

	/** Feedbacks à traiter de la vue antérieurs à la période (compteurs toutes dates du backend). */
	readonly olderNew = computed(() => {
		const counts = this.newCounts();
		return counts ? Math.max(0, (counts[NEW_COUNT_KEYS[this.view()]] ?? 0) - this.newByView()[this.view()]) : 0;
	});

	readonly filterFields = computed<FilterField[]>(() => {
		const entries = this.entries();
		const options = (values: [string, string][]): FilterField['options'] =>
			[...new Map(values.filter(([value]) => !!value)).entries()].map(([value, label]) => ({value, label})).sort((a, b) => a.label.localeCompare(b.label));
		switch (this.view()) {
			case 'ANSWERS':
			case 'PASSAGES':
				return [
					{key: 'category', label: 'admin.feedback.filter.category', options: options(entries.map(e => [e.category, `feedback.category.${e.category}`]))}
				];
			case 'TRANSLATIONS':
				return [
					{
						key: 'errorType',
						label: 'admin.feedback.filter.errorType',
						options: options(entries.map(e => ['errorType' in e ? e.errorType : undefined, `translation-feedback.type.${'errorType' in e ? e.errorType : ''}`]))
					},
					{key: 'language', label: 'admin.feedback.filter.language', options: options(entries.map(e => [languages(e), languages(e)]))}
				];
			default:
				return [
					{
						key: 'documentId',
						label: 'admin.feedback.filter.document',
						options: options(entries.filter(isSourceFeedback).map(e => [e.documentId, documentLabel(e)]))
					}
				];
		}
	});

	readonly statusCounts = computed(() => {
		const counts: Record<StatusFilter, number> = {ALL: 0, NEW: 0, TREATED: 0, OBSOLETE: 0};
		for (const entry of this.filtered()) {
			counts.ALL++;
			counts[entry.status]++;
		}
		return counts;
	});

	/** Lignes de la liste : filtrées, triées. */
	readonly rows = computed(() => {
		const {status} = this.filters();
		const {active, direction} = this.sort();
		const rows = this.filtered().filter(entry => status === 'ALL' || entry.status === status);
		if (!direction) return rows;
		const sign = direction === 'asc' ? 1 : -1;
		return [...rows].sort((a, b) => {
			const [x, y] = [sortValue(a, active), sortValue(b, active)];
			return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * sign;
		});
	});

	readonly selectedIndex = computed(() => this.rows().findIndex(entry => entry.id === this.selectedId()));
	readonly selected = computed(() => this.rows()[this.selectedIndex()] ?? null);

	private readonly feedback = inject(FeedbackService);
	private readonly notif = inject(ObNotificationService);
	private readonly data = signal<FeedbackData>({answers: [], translations: [], sources: []});
	private readonly newCounts = toSignal(this.feedback.newFeedbackCounts$, {initialValue: null});
	private readonly reload$ = new BehaviorSubject<void>(undefined);
	/** Feedbacks (`<cible>:<id>`) dont un changement de statut est en cours. */
	private readonly pendingStatuses = new Map<string, PendingStatus>();
	private statusVersion = 0;
	private loadedRange: TimeRange = '30d';

	private readonly filtered = computed(() => this.entries().filter(entry => matchesFilters(entry, this.filters())));

	constructor() {
		combineLatest([toObservable(this.range), this.reload$])
			.pipe(
				switchMap(([range]) => {
					this.loading.set(true);
					return forkJoin({
						answers: this.feedback.listMessageFeedback(range, true, undefined, undefined, 'ANSWER'),
						translations: this.feedback.listMessageFeedback(range, true, undefined, undefined, 'TRANSLATION'),
						sources: this.feedback.listSourceFeedback(range)
					}).pipe(
						map(data => ({data, range})),
						catchError(() => {
							this.loading.set(false);
							// Période rétablie : les données affichées restent celles de la dernière période chargée.
							this.range.set(this.loadedRange);
							this.notif.error('admin.feedback.load.error');
							return EMPTY;
						})
					);
				}),
				takeUntilDestroyed()
			)
			.subscribe(({data, range}) => {
				this.loadedRange = range;
				this.data.set(data);
				this.loading.set(false);
			});
	}

	/** Recharge la période et les compteurs (ouverture du panneau d'administration). */
	reload(): void {
		this.reload$.next();
		this.feedback.refreshNewFeedbackCount();
	}

	setRange(range: TimeRange): void {
		this.range.set(range);
	}

	setView(view: FeedbackView): void {
		if (view === this.view()) return;
		this.view.set(view);
		this.filters.update(({status}) => ({status}));
		this.sort.set(DEFAULT_SORT);
		this.selectedId.set(null);
	}

	setStatusFilter(status: StatusFilter): void {
		this.filters.update(filters => ({...filters, status}));
	}

	setFilter(key: FilterKey, value: string | undefined): void {
		this.filters.update(filters => ({...filters, [key]: value || undefined}));
	}

	open(entry: FeedbackEntry): void {
		this.selectedId.set(entry.id);
	}

	close(): void {
		this.selectedId.set(null);
	}

	/** Feedback précédent (-1) ou suivant (+1) de la liste. */
	step(delta: number): void {
		const next = this.rows()[this.selectedIndex() + delta];
		if (next) this.selectedId.set(next.id);
	}

	/**
	 * Change le statut (mise à jour optimiste). Si le feedback ouvert quitte la liste (filtre de statut), le détail passe
	 * au suivant : on enchaîne le traitement. Les identifiants partent par lots de `STATUS_BATCH` (limite du backend).
	 * Un échec rétablit le dernier statut confirmé des feedbacks du lot, sauf ceux qu'un changement plus récent attend.
	 */
	changeStatus(entries: FeedbackEntry[], status: FeedbackStatus): void {
		const changed = entries.filter(entry => entry.status !== status);
		if (!changed.length) return;
		const index = this.selectedIndex();
		const following = index < 0 ? [] : [...this.rows().slice(index + 1), ...this.rows().slice(0, index).reverse()];
		const view = this.view();
		const origin = view === 'SOURCES' ? 'sources' : view === 'TRANSLATIONS' ? 'translations' : 'answers';
		const target = origin === 'sources' ? 'sources' : 'messages';
		const version = this.trackPending(target, changed);
		const opened = this.selectedId();
		const ids = changed.map(entry => entry.id);
		this.setStatuses(origin, new Set(ids), () => status);
		if (index >= 0 && this.selectedIndex() < 0) {
			const remaining = new Set(this.rows().map(entry => entry.id));
			this.selectedId.set(following.find(entry => remaining.has(entry.id))?.id ?? null);
		}
		const advanced = this.selectedId();
		for (let start = 0; start < ids.length; start += STATUS_BATCH) {
			const batch = ids.slice(start, start + STATUS_BATCH);
			this.feedback.updateStatuses(target, batch, status).subscribe({
				complete: () => this.confirmStatuses(origin, target, batch, status),
				error: () => {
					const reverted = this.revertStatuses(origin, target, batch, version);
					// Détail rendu au feedback d'origine s'il a été rétabli, sauf si l'utilisateur a navigué ou changé de vue.
					if (reverted.includes(opened) && this.view() === view && this.selectedId() === advanced) this.selectedId.set(opened);
					this.notif.error('admin.feedback.status.error');
				}
			});
		}
	}

	/** Enregistre le changement comme le plus récent attendu pour chaque feedback, et renvoie sa version. */
	private trackPending(target: string, changed: FeedbackEntry[]): number {
		const version = ++this.statusVersion;
		for (const entry of changed) {
			const key = `${target}:${entry.id}`;
			const pending = this.pendingStatuses.get(key);
			this.pendingStatuses.set(key, {confirmed: pending?.confirmed ?? entry.status, version, inFlight: (pending?.inFlight ?? 0) + 1, reverted: false});
		}
		return version;
	}

	/** Statut confirmé par le backend ; affiché si le changement le plus récent a échoué entre-temps. */
	private confirmStatuses(origin: keyof FeedbackData, target: string, batch: number[], status: FeedbackStatus): void {
		const shown = batch.filter(id => {
			const pending = this.settle(`${target}:${id}`);
			pending.confirmed = status;
			return pending.reverted;
		});
		this.setStatuses(origin, new Set(shown), () => status);
	}

	/** Rétablit le dernier statut confirmé des feedbacks du lot dont ce changement est le plus récent, et les renvoie. */
	private revertStatuses(origin: keyof FeedbackData, target: string, batch: number[], version: number): number[] {
		const confirmed = new Map<number, FeedbackStatus>();
		for (const id of batch) {
			const pending = this.settle(`${target}:${id}`);
			if (pending.version !== version) continue;
			pending.reverted = true;
			confirmed.set(id, pending.confirmed);
		}
		this.setStatuses(origin, new Set(confirmed.keys()), id => confirmed.get(id));
		return [...confirmed.keys()];
	}

	/** Requête terminée pour ce feedback : oublié quand plus aucune n'est en cours. */
	private settle(key: string): PendingStatus {
		const pending = this.pendingStatuses.get(key);
		if (--pending.inFlight === 0) this.pendingStatuses.delete(key);
		return pending;
	}

	private setStatuses(origin: keyof FeedbackData, ids: ReadonlySet<number>, status: (id: number) => FeedbackStatus): void {
		this.data.update(data => ({
			...data,
			[origin]: (data[origin] as FeedbackEntry[]).map(entry => (ids.has(entry.id) ? {...entry, status: status(entry.id)} : entry))
		}));
	}
}
