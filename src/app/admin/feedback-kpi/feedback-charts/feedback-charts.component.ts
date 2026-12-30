import {ChangeDetectionStrategy, Component, computed, inject, input} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {DecimalPipe} from '@angular/common';
import {TranslatePipe, TranslateService} from '@ngx-translate/core';
import {ChartConfiguration, Chart as ChartJS, registerables} from 'chart.js';
import {BaseChartDirective} from 'ng2-charts';
import {FeedbackEntry, FeedbackView} from '../../../shared/model/feedback';
import {documentLabel, isPositive, isSourceFeedback} from '../feedback-entries';

ChartJS.register(...registerables);

/** Jour (`yyyy-MM-dd`) d'un horodatage dans le fuseau du navigateur, celui des dates de la liste. */
function localDay(timestamp: string): string {
	const date = new Date(timestamp);
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Nombre de libellés au plus dans la répartition des retours négatifs. */
const TOP = 8;

/** Indicateurs et graphiques des feedbacks d'une vue sur la période. */
@Component({
	selector: 'zco-feedback-charts',
	templateUrl: './feedback-charts.component.html',
	styleUrl: './feedback-charts.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [BaseChartDirective, DecimalPipe, TranslatePipe]
})
export class FeedbackChartsComponent {
	readonly view = input.required<FeedbackView>();
	readonly entries = input.required<FeedbackEntry[]>();

	readonly kpis = computed(() => {
		const entries = this.entries();
		const positive = entries.filter(isPositive).length;
		return {
			total: entries.length,
			positive,
			negative: entries.length - positive,
			satisfaction: entries.length ? (100 * positive) / entries.length : null,
			toTreat: entries.filter(entry => entry.status === 'NEW').length
		};
	});

	readonly timelineOptions: ChartConfiguration<'bar'>['options'] = {
		responsive: true,
		maintainAspectRatio: false,
		scales: {x: {stacked: true}, y: {stacked: true, beginAtZero: true, ticks: {precision: 0}}},
		plugins: {legend: {position: 'bottom'}}
	};

	readonly breakdownOptions: ChartConfiguration<'bar'>['options'] = {
		indexAxis: 'y',
		responsive: true,
		maintainAspectRatio: false,
		scales: {x: {beginAtZero: true, ticks: {precision: 0}}},
		plugins: {legend: {display: false}}
	};

	/** Retours positifs et négatifs par jour. */
	readonly timeline = computed<ChartConfiguration<'bar'>['data']>(() => {
		this.lang();
		const days = new Map<string, {positive: number; negative: number}>();
		for (const entry of [...this.entries()].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())) {
			const day = localDay(entry.timestamp);
			const counts = days.get(day) ?? {positive: 0, negative: 0};
			counts[isPositive(entry) ? 'positive' : 'negative']++;
			days.set(day, counts);
		}
		const values = [...days.values()];
		return {
			labels: [...days.keys()].map(day => day.split('-').reverse().join('.')),
			datasets: [
				{label: this.translate.instant('admin.feedback.positive'), data: values.map(v => v.positive), backgroundColor: '#66bb6a'},
				{label: this.translate.instant('admin.feedback.negative'), data: values.map(v => v.negative), backgroundColor: '#ef5350'}
			]
		};
	});

	/** Retours négatifs par catégorie, type d'erreur ou document selon la vue (les plus fréquents). */
	readonly breakdown = computed<ChartConfiguration<'bar'>['data']>(() => {
		this.lang();
		// Regroupés par clé (document : identifiant, deux documents pouvant porter le même titre), affichés par libellé.
		const counts = new Map<string, {label: string; count: number}>();
		for (const entry of this.entries().filter(e => !isPositive(e))) {
			const key = isSourceFeedback(entry) ? entry.documentId : this.breakdownLabel(entry);
			const group = counts.get(key) ?? {label: this.breakdownLabel(entry), count: 0};
			group.count++;
			counts.set(key, group);
		}
		const top = [...counts.values()].sort((a, b) => b.count - a.count).slice(0, TOP);
		return {
			labels: top.map(group => group.label),
			datasets: [{label: this.translate.instant('admin.feedback.negative'), data: top.map(group => group.count), backgroundColor: '#ef5350'}]
		};
	});

	readonly breakdownTitle = computed(() => {
		switch (this.view()) {
			case 'TRANSLATIONS':
				return 'admin.feedback.chart.byErrorType';
			case 'SOURCES':
				return 'admin.feedback.chart.byDocument';
			default:
				return 'admin.feedback.chart.byCategory';
		}
	});

	private readonly translate = inject(TranslateService);
	private readonly lang = toSignal(this.translate.onLangChange);

	private breakdownLabel(entry: FeedbackEntry): string {
		if (isSourceFeedback(entry)) return documentLabel(entry);
		const errorType = entry.errorType;
		if (this.view() === 'TRANSLATIONS') {
			return errorType ? this.translate.instant(`translation-feedback.type.${errorType}`) : this.translate.instant('admin.feedback.chart.unspecified');
		}
		return entry.category ? this.translate.instant(`feedback.category.${entry.category}`) : this.translate.instant('admin.feedback.chart.unspecified');
	}
}
