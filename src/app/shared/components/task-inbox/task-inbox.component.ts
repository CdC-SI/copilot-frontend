import {ChangeDetectionStrategy, Component, inject, signal} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {DatePipe} from '@angular/common';
import {MatBadge} from '@angular/material/badge';
import {MatIcon} from '@angular/material/icon';
import {MatMenu, MatMenuItem, MatMenuTrigger} from '@angular/material/menu';
import {MatTooltip} from '@angular/material/tooltip';
import {TranslatePipe} from '@ngx-translate/core';
import {ObNotificationService} from '@oblique/oblique';
import {EMPTY, Observable, Subscription, catchError, map, of, switchMap, throwError} from 'rxjs';
import {BackgroundTask, TRANSLATION_TASK, TranslationResult} from '../../model/task';
import {ConversationService} from '../../services/conversation.service';
import {TaskService} from '../../services/task.service';
import {downloadBlob} from '../../utils/file-download.utils';
import {pollUntil} from '../../utils/poll-until';

/** Intervalle du polling des tâches terminées pas encore vues (ms). */
export const TASKS_POLL_INTERVAL_MS = 15_000;

/**
 * « Mes tâches » (F8) : cloche de l'en-tête. Interroge les tâches terminées pas encore vues (pastille), notifie celles
 * qui se terminent pendant la session (pas celles trouvées au premier passage : la pastille suffit) ; le panneau
 * liste les tâches, permet d'annuler ou de relancer, de télécharger le fichier d'une traduction (F7), et marque vues les tâches terminées (rafraîchi, tant qu'il est
 * ouvert, quand une tâche se termine).
 */
@Component({
	selector: 'zco-task-inbox',
	templateUrl: './task-inbox.component.html',
	styleUrl: './task-inbox.component.css',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [DatePipe, MatBadge, MatIcon, MatMenu, MatMenuItem, MatMenuTrigger, MatTooltip, TranslatePipe]
})
export class TaskInboxComponent {
	readonly unseen = signal<BackgroundTask[]>([]);
	/** Tâches du panneau ; `null` : chargement en cours. */
	readonly tasks = signal<BackgroundTask[] | null>(null);
	private readonly taskService = inject(TaskService);
	private readonly notif = inject(ObNotificationService);
	private readonly conversationService = inject(ConversationService);
	/** Issues déjà connues, par tâche et date de fin (une tâche relancée peut se terminer à nouveau). */
	private readonly known = new Set<string>();
	private firstPoll = true;
	private panelOpen = false;
	private loading?: Subscription;

	constructor() {
		pollUntil(() => this.taskService.unseen().pipe(catchError(() => of(null))), {intervalMs: TASKS_POLL_INTERVAL_MS, isDone: () => false})
			.pipe(takeUntilDestroyed())
			.subscribe(tasks => tasks && this.onUnseen(tasks));
	}

	open(): void {
		this.panelOpen = true;
		this.tasks.set(null);
		this.refresh();
	}

	close(): void {
		this.panelOpen = false;
		this.loading?.unsubscribe();
	}

	cancel(task: BackgroundTask): void {
		this.update(this.taskService.cancel(task.id));
	}

	retry(task: BackgroundTask): void {
		this.update(this.taskService.retry(task.id));
	}

	/** Télécharge le fichier traduit : résultat lu dans le détail de la tâche, fichier dans les pièces jointes de la conversation. */
	download(task: BackgroundTask): void {
		this.taskService
			.get(task.id)
			.pipe(
				switchMap(detail => {
					const result = detail.result as TranslationResult | undefined;
					if (!result?.attachmentId || !detail.conversationId) return throwError(() => new Error('no result'));
					return this.conversationService.downloadAttachment(detail.conversationId, result.attachmentId).pipe(map(blob => ({blob, filename: result.filename})));
				}),
				catchError(() => {
					this.notif.error('tasks.download.error');
					return EMPTY;
				})
			)
			.subscribe(({blob, filename}) => downloadBlob(blob, filename));
	}

	canDownload(task: BackgroundTask): boolean {
		return task.type === TRANSLATION_TASK && task.status === 'SUCCEEDED' && !!task.conversationId;
	}

	canCancel(task: BackgroundTask): boolean {
		return task.status === 'QUEUED' || task.status === 'RUNNING';
	}

	canRetry(task: BackgroundTask): boolean {
		return task.status === 'FAILED' || task.status === 'CANCELLED';
	}

	private onUnseen(tasks: BackgroundTask[]): void {
		this.unseen.set(tasks);
		const fresh = tasks.filter(task => !this.known.has(this.key(task)));
		for (const task of fresh) {
			if (!this.firstPoll) {
				this.notify(task);
			}
			this.known.add(this.key(task));
		}
		this.firstPoll = false;
		// Panneau ouvert : tant que des tâches restent non vues (fin récente, échec d'un chargement ou d'un accusé), recharger.
		if (this.panelOpen && tasks.length) {
			this.refresh(true);
		}
	}

	private notify(task: BackgroundTask): void {
		const params = {title: task.title};
		if (task.status === 'SUCCEEDED') {
			this.notif.success({message: 'tasks.notification.succeeded', messageParams: params});
		} else if (task.status === 'FAILED') {
			this.notif.error({message: 'tasks.notification.failed', messageParams: params});
		}
	}

	/**
	 * Recharge la liste du panneau puis marque vues les tâches terminées qu'elle affiche.
	 * @param silent rechargement automatique : pas de notification d'erreur (répétée à chaque poll).
	 */
	private refresh(silent = false): void {
		this.loading?.unsubscribe();
		this.loading = this.taskService.list(silent).subscribe({
			next: tasks => {
				this.tasks.set(tasks);
				this.acknowledge(tasks);
			},
			error: () => this.tasks.update(tasks => tasks ?? [])
		});
	}

	private acknowledge(tasks: BackgroundTask[]): void {
		const seen = new Set<string>();
		for (const task of tasks.filter(t => !t.seen && !this.canCancel(t))) {
			seen.add(task.id);
			this.known.add(this.key(task));
			this.taskService.markSeen(task.id).subscribe({error: () => undefined});
		}
		this.unseen.update(unseen => unseen.filter(task => !seen.has(task.id)));
	}

	private key(task: BackgroundTask): string {
		return `${task.id}:${task.finishedAt}`;
	}

	/**
	 * Remplace la tâche par la réponse ; en cas de refus (déjà terminée, déjà relancée…), recharge la liste. Un
	 * rechargement en cours est abandonné : sa réponse pourrait réafficher l'état antérieur à l'action.
	 */
	private update(request: Observable<BackgroundTask>): void {
		this.loading?.unsubscribe();
		request.subscribe({
			next: updated => this.tasks.update(tasks => tasks?.map(task => (task.id === updated.id ? updated : task)) ?? null),
			error: () => this.refresh()
		});
	}
}
