import {ChangeDetectionStrategy, Component, inject, signal} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {DatePipe} from '@angular/common';
import {MatBadge} from '@angular/material/badge';
import {MatIcon} from '@angular/material/icon';
import {MatMenu, MatMenuItem, MatMenuTrigger} from '@angular/material/menu';
import {MatTooltip} from '@angular/material/tooltip';
import {TranslatePipe} from '@ngx-translate/core';
import {ObNotificationService} from '@oblique/oblique';
import {EMPTY, Observable, Subscription, catchError, exhaustMap, map, of, switchMap, tap, throwError} from 'rxjs';
import {BackgroundTask, TRANSLATION_TASK, TranslationResult} from '../../model/task';
import {ConversationService} from '../../services/conversation.service';
import {TaskService} from '../../services/task.service';
import {downloadBlob} from '../../utils/file-download.utils';
import {pollUntil} from '../../utils/poll-until';

/** Intervalle du polling des tâches terminées pas encore vues (ms). */
export const TASKS_POLL_INTERVAL_MS = 15_000;
/** Durée maximale du polling après le dernier lancement d'une tâche (ms), qu'elle aboutisse ou non. */
export const TASKS_POLL_TTL_MS = 10 * 60_000;

/**
 * « Mes tâches » (F8) : bouton de l'en-tête. Les tâches terminées pas encore vues (pastille) sont lues une fois au
 * démarrage ; si des tâches sont en attente ou en cours (page rechargée pendant une traduction), leur suivi reprend comme
 * après un lancement. Après le lancement d'une tâche (`TaskService.launched()`, relance depuis le panneau), la liste est
 * interrogée jusqu'à ce qu'aucune tâche ne soit en attente ou en cours, ou au plus `TASKS_POLL_TTL_MS` après le dernier
 * lancement. Les tâches qui se terminent pendant ce suivi sont notifiées ; le panneau liste les tâches (bouton « Actualiser »), permet d'annuler ou de relancer, de télécharger
 * le fichier d'une traduction (F7), et marque vues les tâches terminées (rafraîchi, tant qu'il est ouvert, quand une
 * tâche se termine). Toute tâche vue se terminer pour la première fois est signalée (`TaskService.finished`), sans
 * notification si elle l'est par le panneau.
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
	/** Fin du suivi lancé par le dernier lancement de tâche. */
	private deadline = 0;
	/** Nombre de lancements : une réponse antérieure au dernier lancement ne peut pas arrêter le suivi. */
	private launchCount = 0;
	/** Le panneau a chargé la liste : la lecture du démarrage, plus ancienne, est ignorée. */
	private listed = false;
	private panelOpen = false;
	private loading?: Subscription;

	constructor() {
		this.fetchUnseen()
			.pipe(takeUntilDestroyed())
			.subscribe(tasks => tasks && !this.listed && this.onUnseen(tasks, false));
		this.taskService
			.launches()
			.pipe(
				tap(() => {
					this.launchCount++;
					this.deadline = Date.now() + TASKS_POLL_TTL_MS;
				}),
				// Un lancement pendant le suivi ne fait que repousser son échéance (répétitions d'un flux rejoué comprises).
				exhaustMap(() =>
					pollUntil(() => this.fetchAll(), {
						intervalMs: TASKS_POLL_INTERVAL_MS,
						initialDelayMs: TASKS_POLL_INTERVAL_MS,
						isDone: ({tasks, current}) => current && !!tasks && !tasks.some(task => this.canCancel(task)),
						continueWhile: () => Date.now() < this.deadline
					})
				),
				takeUntilDestroyed()
			)
			.subscribe(({tasks}) => tasks && this.onUnseen(this.finishedUnseen(tasks), true));
		// Après l'abonnement aux lancements, qu'il déclenche.
		this.fetchAll()
			.pipe(takeUntilDestroyed())
			.subscribe(({tasks}) => tasks?.some(task => this.canCancel(task)) && this.taskService.launched());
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

	/** Bouton « Actualiser » du panneau. */
	reload(): void {
		this.refresh();
	}

	cancel(task: BackgroundTask): void {
		this.update(this.taskService.cancel(task.id));
	}

	retry(task: BackgroundTask): void {
		this.update(this.taskService.retry(task.id).pipe(tap(() => this.taskService.launched())));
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

	/** @param watching suivi après un lancement : notifie les tâches qui viennent de se terminer (pas au démarrage : la pastille suffit). */
	private onUnseen(tasks: BackgroundTask[], watching: boolean): void {
		this.unseen.set(tasks);
		for (const task of tasks.filter(t => !this.known.has(this.key(t)))) {
			if (watching) {
				this.notify(task);
				this.taskService.finished(task);
			}
			this.known.add(this.key(task));
		}
		// Panneau ouvert : tant que des tâches restent non vues (fin récente, échec d'un chargement ou d'un accusé), recharger.
		if (this.panelOpen && tasks.length) {
			this.refresh(true);
		}
	}

	private fetchUnseen(): Observable<BackgroundTask[] | null> {
		return this.taskService.unseen().pipe(catchError(() => of(null)));
	}

	/** Liste complète pendant le suivi : les tâches en attente ou en cours décident de sa fin, si aucun lancement n'a suivi la requête. */
	private fetchAll(): Observable<{tasks: BackgroundTask[] | null; current: boolean}> {
		const launch = this.launchCount;
		return this.taskService.list(true).pipe(
			catchError(() => of(null)),
			map(tasks => ({tasks, current: launch === this.launchCount}))
		);
	}

	private finishedUnseen(tasks: BackgroundTask[]): BackgroundTask[] {
		return tasks.filter(task => !task.seen && !this.canCancel(task));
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
				this.listed = true;
				this.tasks.set(tasks);
				this.acknowledge(tasks);
			},
			error: () => this.tasks.update(tasks => tasks ?? [])
		});
	}

	/** Marque vues les tâches terminées de la liste : plus aucune non vue (y compris celles vues depuis un autre onglet). */
	private acknowledge(tasks: BackgroundTask[]): void {
		for (const task of this.finishedUnseen(tasks)) {
			if (!this.known.has(this.key(task))) this.taskService.finished(task);
			this.known.add(this.key(task));
			this.taskService.markSeen(task.id).subscribe({error: () => undefined});
		}
		this.unseen.set([]);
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
