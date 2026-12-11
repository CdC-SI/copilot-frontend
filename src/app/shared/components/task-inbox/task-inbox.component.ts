import {ChangeDetectionStrategy, Component, inject, signal} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {DatePipe} from '@angular/common';
import {MatBadge} from '@angular/material/badge';
import {MatIcon} from '@angular/material/icon';
import {MatMenu, MatMenuTrigger} from '@angular/material/menu';
import {MatTooltip} from '@angular/material/tooltip';
import {TranslatePipe} from '@ngx-translate/core';
import {ObNotificationService} from '@oblique/oblique';
import {Observable, catchError, of} from 'rxjs';
import {BackgroundTask} from '../../model/task';
import {TaskService} from '../../services/task.service';
import {pollUntil} from '../../utils/poll-until';

/** Intervalle du polling des tâches terminées pas encore vues (ms). */
export const TASKS_POLL_INTERVAL_MS = 15_000;

/**
 * « Mes tâches » (F8) : cloche de l'en-tête. Interroge les tâches terminées pas encore vues (pastille), notifie celles
 * qui se terminent pendant la session (pas celles trouvées au premier passage : la pastille suffit) ; le panneau
 * liste les tâches, permet d'annuler ou de relancer, et marque vues les tâches terminées.
 */
@Component({
	selector: 'zco-task-inbox',
	templateUrl: './task-inbox.component.html',
	styleUrl: './task-inbox.component.css',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [DatePipe, MatBadge, MatIcon, MatMenu, MatMenuTrigger, MatTooltip, TranslatePipe]
})
export class TaskInboxComponent {
	readonly unseen = signal<BackgroundTask[]>([]);
	/** Tâches du panneau ; `null` : chargement en cours. */
	readonly tasks = signal<BackgroundTask[] | null>(null);
	private readonly taskService = inject(TaskService);
	private readonly notif = inject(ObNotificationService);
	/** Issues déjà connues, par tâche et date de fin (une tâche relancée peut se terminer à nouveau). */
	private readonly known = new Set<string>();
	private firstPoll = true;

	constructor() {
		pollUntil(() => this.taskService.unseen().pipe(catchError(() => of(null))), {intervalMs: TASKS_POLL_INTERVAL_MS, isDone: () => false})
			.pipe(takeUntilDestroyed())
			.subscribe(tasks => tasks && this.onUnseen(tasks));
	}

	open(): void {
		this.load();
		const unseen = this.unseen();
		this.unseen.set([]);
		unseen.forEach(task => this.taskService.markSeen(task.id).subscribe({error: () => undefined}));
	}

	cancel(task: BackgroundTask): void {
		this.update(this.taskService.cancel(task.id));
	}

	retry(task: BackgroundTask): void {
		this.update(this.taskService.retry(task.id));
	}

	canCancel(task: BackgroundTask): boolean {
		return task.status === 'QUEUED' || task.status === 'RUNNING';
	}

	canRetry(task: BackgroundTask): boolean {
		return task.status === 'FAILED' || task.status === 'CANCELLED';
	}

	private onUnseen(tasks: BackgroundTask[]): void {
		this.unseen.set(tasks);
		for (const task of tasks) {
			const key = `${task.id}:${task.finishedAt}`;
			if (!this.known.has(key) && !this.firstPoll) {
				this.notify(task);
			}
			this.known.add(key);
		}
		this.firstPoll = false;
	}

	private notify(task: BackgroundTask): void {
		const params = {title: task.title};
		if (task.status === 'SUCCEEDED') {
			this.notif.success({message: 'tasks.notification.succeeded', messageParams: params});
		} else if (task.status === 'FAILED') {
			this.notif.error({message: 'tasks.notification.failed', messageParams: params});
		}
	}

	private load(): void {
		this.tasks.set(null);
		this.taskService.list().subscribe({next: tasks => this.tasks.set(tasks), error: () => this.tasks.set([])});
	}

	/** Remplace la tâche par la réponse ; en cas de refus (déjà terminée, déjà relancée…), recharge la liste. */
	private update(request: Observable<BackgroundTask>): void {
		request.subscribe({
			next: updated => this.tasks.update(tasks => tasks?.map(task => (task.id === updated.id ? updated : task)) ?? null),
			error: () => this.load()
		});
	}
}
