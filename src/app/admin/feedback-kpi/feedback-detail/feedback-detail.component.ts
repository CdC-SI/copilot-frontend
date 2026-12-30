import {ChangeDetectionStrategy, Component, computed, inject, input, output} from '@angular/core';
import {DatePipe} from '@angular/common';
import {MatButton, MatIconButton} from '@angular/material/button';
import {MatIcon} from '@angular/material/icon';
import {MatTooltip} from '@angular/material/tooltip';
import {TranslatePipe} from '@ngx-translate/core';
import {ObButtonDirective, ObNotificationService} from '@oblique/oblique';
import {MarkdownComponent} from 'ngx-markdown';
import {FeedbackEntry, FeedbackStatus, FeedbackView, IMessageFeedback, ISourceFeedback} from '../../../shared/model/feedback';
import {SourceComponent} from '../../../shared/components/source-list/source/source.component';
import {UploadService} from '../../../shared/services/upload.service';
import {openOrDownloadBlob} from '../../../shared/utils/file-download.utils';
import {FeedbackStatusSelectComponent} from '../feedback-status-select/feedback-status-select.component';
import {documentLabel, isPositive, isSourceFeedback} from '../feedback-entries';

/**
 * Détail d'un feedback, à côté de la liste : contexte complet, statut en un clic et navigation précédent / suivant
 * (← / → quand le panneau a le focus, Échap pour le fermer).
 */
@Component({
	selector: 'zco-feedback-detail',
	templateUrl: './feedback-detail.component.html',
	styleUrl: './feedback-detail.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [
		MatButton,
		MatIconButton,
		ObButtonDirective,
		MatIcon,
		MatTooltip,
		MarkdownComponent,
		SourceComponent,
		FeedbackStatusSelectComponent,
		DatePipe,
		TranslatePipe
	],
	host: {
		role: 'region',
		tabindex: '-1',
		'aria-labelledby': 'feedback-detail-title',
		'(keydown.arrowleft)': 'navigate($event, -1)',
		'(keydown.arrowright)': 'navigate($event, 1)',
		'(keydown.escape)': 'closed.emit()'
	}
})
export class FeedbackDetailComponent {
	readonly view = input.required<FeedbackView>();
	readonly entry = input.required<FeedbackEntry>();
	/** Rang (à partir de 1) du feedback dans la liste, et taille de la liste. */
	readonly position = input.required<number>();
	readonly total = input.required<number>();
	readonly step = output<number>();
	readonly closed = output<void>();
	readonly statusChange = output<FeedbackStatus>();

	readonly message = computed(() => (isSourceFeedback(this.entry()) ? null : (this.entry() as IMessageFeedback)));
	readonly source = computed(() => (isSourceFeedback(this.entry()) ? (this.entry() as ISourceFeedback) : null));
	readonly positive = computed(() => isPositive(this.entry()));
	readonly translation = computed(() => this.view() === 'TRANSLATIONS');
	readonly documentLabel = documentLabel;

	private readonly upload = inject(UploadService);
	private readonly notif = inject(ObNotificationService);

	/** ← / → hors champ de saisie et liste déroulante. */
	navigate(event: Event, delta: number): void {
		const target = event.target as HTMLElement;
		if (target.closest('input, textarea, mat-select, [contenteditable="true"]')) return;
		event.preventDefault();
		this.go(delta);
	}

	go(delta: number): void {
		const next = this.position() + delta;
		if (next >= 1 && next <= this.total()) this.step.emit(delta);
	}

	downloadDocument(source: ISourceFeedback): void {
		const name = source.documentTitle ?? source.documentId;
		this.upload.downloadSourceDocument(name).subscribe({
			next: blob => openOrDownloadBlob(blob, name),
			error: () => this.notif.error('admin.feedback.download.error')
		});
	}
}
